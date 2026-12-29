import React, {lazy, Suspense, useEffect, useMemo, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {invoke} from '@tauri-apps/api/core';
import {open} from '@tauri-apps/plugin-dialog';
import {getCurrentWebview} from '@tauri-apps/api/webview';
import {FolderOpen, LayoutDashboard, Library, Settings, Plus, Search, File, ExternalLink, Archive, ArrowLeft, Moon, Sun, Tag, X, RotateCw, GitBranch, Save, ChevronDown, ChevronUp, Upload, History, Copy, FolderInput} from 'lucide-react';
import './style.css';
import {version as appVersion} from '../package.json';
import ProjectModelCover from './ProjectModelCover';
import ProjectPreviewSettings from './ProjectPreviewSettings';
import ProjectFileTile from './ProjectFileTile';
import SelectedFilePrintInfo from './SelectedFilePrintInfo';
import ProjectVersionComparison from './ProjectVersionComparison';
import ProjectPrintHistory from './ProjectPrintHistory';
import LibraryBackupSettings from './LibraryBackupSettings';
import PublicationMarks, {publicationPlatforms} from './PublicationMarks';
import type {PublicationUrls,PublicationPlatform} from './PublicationMarks';
import {acceptsFileType, matchingFiles} from './projectSearch';
import type {FileFilter} from './projectSearch';
import {prerenderProject} from './projectThumbnails';
const ModelPreview = lazy(() => import('./ModelPreview'));

type Status='idea'|'working'|'testing'|'finished';
type Project={id:string;name:string;slug:string;description:string;status:Status;tags:string[];createdAt:string;updatedAt:string;archived:boolean;fileCount:number};
type SavedFilter={name:string;query:string;status:string;category:string;completeness:string;archived:boolean;fileType:FileFilter;recent:boolean};
const builtInFilters: SavedFilter[] = [
  {name:'Druckbereit',query:'',status:'all',category:'all',completeness:'complete',archived:false,fileType:'3mf',recent:false},
  {name:'3MF fehlt',query:'',status:'all',category:'all',completeness:'all',archived:false,fileType:'missing3mf',recent:false},
  {name:'In den letzten 7 Tagen geändert',query:'',status:'all',category:'all',completeness:'all',archived:false,fileType:'all',recent:true},
];
function readSavedFilters(): SavedFilter[] {
  try {
    const value = JSON.parse(localStorage.getItem('3db.projectFilters') || '[]');
    return Array.isArray(value) ? value.filter(item => item && typeof item.name === 'string') : [];
  } catch {return [];}
}
type ProjectFile={relativePath:string;extension:string;sizeBytes:number};
type FileChange={relativePath:string;kind:'added'|'modified'|'missing';sizeBytes:number};
type ScanResult={changes:FileChange[];baselineCreated:boolean};
type VersionInfo={id:string;projectId:string;label:string;description:string;createdAt:string;fileCount:number;totalSizeBytes:number};
type VersionFile={relativePath:string;sha256:string;sizeBytes:number};
type VersionResult={version:VersionInfo;files:VersionFile[]};
type FileRevision={id:string;relativePath:string;sha256:string;sizeBytes:number;capturedAt:string;source:string};
type FileImportResult={imported:string[];replaced:string[];unchanged:string[]};
type ImportEntry={sourceRelativePath:string;targetRelativePath:string;sizeBytes:number;category:string};
type ImportPreview={suggestedName:string;entries:ImportEntry[];totalSizeBytes:number;conflicts:string[];skippedLinks:number};
type Variant={id:string;projectId:string;name:string;description:string;createdAt:string};
type VariantFileLink={variantId:string;relativePath:string};
type VariantOverview={variants:Variant[];links:VariantFileLink[]};
type ImportMapping={sourceRelativePath:string;category:string;targetName:string|null};
type Input={name:string;description:string;status:Status;tags:string[]};
type ProjectDetails={category:string;author:string;license:string;sourceUrl:string;makerworldUrl:string;publications:PublicationUrls};

type CheckItem={id:string;label:string;ruleType:'stl'|'3mf'|'image'|'pdf'|'task';required:boolean;completed:boolean;matchedFiles:string[]};
type CheckSummary={projectId:string;done:number;total:number;percent:number;complete:boolean};
type CheckResult={summary:CheckSummary;items:CheckItem[]};
type Requirement={kind:string;required:boolean};
type DetailTab='Dateien'|'Varianten & Drucke'|'Versionen'|'Details';
const detailTabs: DetailTab[] = ['Dateien','Varianten & Drucke','Versionen','Details'];
type PanelId='changes'|'versions'|'completeness'|'metadata'|'variants'|'files'|'info';
type PanelConfig={id:PanelId;visible:boolean;column:1|2};
const panelNames:Record<PanelId,string>={changes:'Dateiänderungen',versions:'Versionsverwaltung',completeness:'Vollständigkeit',metadata:'Projektmetadaten',variants:'Projektvarianten',files:'Projektdateien',info:'Projektinformationen'};
const defaultPanels:PanelConfig[]=(Object.keys(panelNames) as PanelId[]).map(id=>({id,visible:true,column:(['metadata','variants','info'].includes(id)?2:1) as 1|2}));
const blankDetails:ProjectDetails={category:'',author:'',license:'',sourceUrl:'',makerworldUrl:'',publications:{}};
type Page='dashboard'|'projects'|'settings'|'import';
type VersionBump='major'|'minor';
// Alte, freie Versionsbezeichnungen bleiben lesbar, sind aber keine gültigen SemVer-Nummern.
function nextVersion(versions:VersionInfo[],kind:VersionBump):string {
 const valid=versions.map(v=>/^v(\d+)\.(\d+)$/.exec(v.label)).filter((m):m is RegExpExecArray=>m!==null).map(m=>[Number(m[1]),Number(m[2])]).filter(([major,minor])=>Number.isSafeInteger(major)&&Number.isSafeInteger(minor));
 if(!valid.length)return 'v1.0';
 valid.sort((a,b)=>b[0]-a[0]||b[1]-a[1]);
 const [major,minor]=valid[0];
 return kind==='major'?`v${major+1}.0`:`v${major}.${minor+1}`;
}
const statusNames:Record<Status,string>={idea:'In Planung',working:'In Arbeit',testing:'Testphase',finished:'Fertig'};
const defaultInput:Input={name:'',description:'',status:'idea',tags:[]};
// Preserve commas and spaces while editing; normalize only when saving.
const parseTags=(text:string):string[]=>[...new Set(text.split(',').map(tag=>tag.trim()).filter(Boolean))];
const date=(str:string)=>new Date(str).toLocaleDateString('de-DE');
const bytes=(n:number)=>n>1048576?(n/1048576).toFixed(1)+' MB':n>1024?(n/1024).toFixed(1)+' KB':n+' B';
function App(){
 const [projects,setProjects]=useState<Project[]>([]),[page,setPage]=useState<Page>('dashboard'),[chosen,setChosen]=useState<string|null>(null);
 const [search,setSearch]=useState(''),[filter,setFilter]=useState<string>('all'),[dashboardFilter,setDashboardFilter]=useState<string>('all'),[includeArchived,setIncludeArchived]=useState(false);
 const [modal,setModal]=useState<'new'|'edit'|null>(null),[form,setForm]=useState<Input>(defaultInput),[formTagsText,setFormTagsText]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [changes,setChanges]=useState<FileChange[]>([]),[scanBusy,setScanBusy]=useState(false);
 const [versions,setVersions]=useState<VersionInfo[]>([]),[versionKind,setVersionKind]=useState<VersionBump>('minor'),[versionDescription,setVersionDescription]=useState(''),[versionBusy,setVersionBusy]=useState(false),[expandedVersion,setExpandedVersion]=useState<string|null>(null),[snapshotFiles,setSnapshotFiles]=useState<VersionFile[]>([]);
 const [fileHistory,setFileHistory]=useState<Record<string,FileRevision[]>>({}),[dropBusy,setDropBusy]=useState(false),[dragOver,setDragOver]=useState(false);
 const [importSource,setImportSource]=useState(''),[importPreview,setImportPreview]=useState<ImportPreview|null>(null),[importMappings,setImportMappings]=useState<ImportMapping[]>([]);
 const [importData,setImportData]=useState<Input>(defaultInput),[importTagsText,setImportTagsText]=useState(''),[importBusy,setImportBusy]=useState(false);
 const [variantInfo,setVariantInfo]=useState<VariantOverview>({variants:[],links:[]}),[variantName,setVariantName]=useState(''),[variantDesc,setVariantDesc]=useState(''),[variantBusy,setVariantBusy]=useState(false),[editVariant,setEditVariant]=useState<string|null>(null);
 const [detailTab, setDetailTab] = useState<DetailTab>('Dateien');
 const [classicDetails, setClassicDetails] = useState(() => localStorage.getItem('3db.details.classic') === 'true');
 const [selectedFile, setSelectedFile] = useState<string | null>(null);
 const [previewClosed, setPreviewClosed] = useState(false);
 const [updatingCover, setUpdatingCover] = useState(false);
 useEffect(() => {
   setDetailTab('Dateien');
   setSelectedFile(null);
   setPreviewClosed(false);
 }, [chosen]);
 useEffect(() => {localStorage.setItem('3db.details.classic', String(classicDetails));}, [classicDetails]);
 function selectProjectFile(path: string) {
   setSelectedFile(path);
   setPreviewClosed(false);
 }
 async function useFileAsCover(id: string, relativePath: string) {
   setUpdatingCover(true);
   try {
     await invoke('set_project_preview_selection', {id, relativePath});
     try {
       if (await prerenderProject(id)) setNotice('Projektvorschau aktualisiert.');
     } finally {
       refreshProjectCover(id);
     }
   } catch (error) {
     setError(String(error));
   } finally {setUpdatingCover(false);}
 } const [files,setFiles]=useState<ProjectFile[]>([]),[libraryPath,setLibraryPath]=useState(''),[showPreviews,setShowPreviews]=useState(()=>localStorage.getItem('pv.preview')!=='false');
 const [theme,setTheme]=useState<'system'|'dark'|'light'>(()=>(localStorage.getItem('pv.theme') as 'system'|'dark'|'light')||'system');
 const [systemDark,setSystemDark]=useState(window.matchMedia('(prefers-color-scheme: dark)').matches);
 const dark=theme==='system'?systemDark:theme==='dark';
 useEffect(()=>{if(projects.length)void refreshCheckSummaries().catch(e=>setError(String(e)));else setCheckSummaries({})},[projects]);
 useEffect(()=>{const media=window.matchMedia('(prefers-color-scheme: dark)');const fn=(e:MediaQueryListEvent)=>setSystemDark(e.matches);media.addEventListener('change',fn);return()=>media.removeEventListener('change',fn)},[]);
 useEffect(()=>{localStorage.setItem('pv.preview',String(showPreviews))},[showPreviews]);
 useEffect(()=>{localStorage.setItem('pv.theme',theme)},[theme]);
 const settingsTabs = ['Darstellung', 'Vorschaubilder', 'Projektbibliothek', 'Diagnose'] as const;
 const [settingsTab, setSettingsTab] = useState<(typeof settingsTabs)[number]>('Darstellung');
 const [previewRevision, setPreviewRevision] = useState<Record<string, number>>({});
 function refreshProjectCover(id: string) {
   setPreviewRevision(old => ({...old, [id]: (old[id] ?? 0) + 1}));
 }
 const [previewProgress, setPreviewProgress] = useState('');
 const [renderingPreviews, setRenderingPreviews] = useState(false);
 const previewLogKey = libraryPath ? '3db.preview.lastRun:' + libraryPath : '';
 useEffect(() => {
   if (previewLogKey) setPreviewProgress(localStorage.getItem(previewLogKey) || '');
 }, [previewLogKey]);
 const [nextLibrary, setNextLibrary] = useState('');
 const generatePreviews = async () => {
   if (renderingPreviews) return;
   setRenderingPreviews(true);
   let saved = 0, skipped = 0, failed = 0;
   try {
     for (const [index, project] of projects.entries()) {
       setPreviewProgress(`Vorschau ${index + 1} von ${projects.length}: ${project.name}`);
       try {
         if (await prerenderProject(project.id)) { saved++; refreshProjectCover(project.id); }
         else skipped++;
       } catch (error) {
         console.warn('Vorschau konnte nicht gespeichert werden', error);
         failed++;
       }
     }
   } finally {
     const summary = `${saved} gespeichert, ${skipped} ohne darstellbares Modell, ${failed} fehlgeschlagen.`;
     setPreviewProgress(summary);
     if (previewLogKey) localStorage.setItem(previewLogKey, summary);
     setRenderingPreviews(false);
   }
 };
 const [movingLibrary, setMovingLibrary] = useState(false);
 const [movedLibrary, setMovedLibrary] = useState('');
 const chooseLibrary = async (migrate = false) => {
   try {
     const selected = await open({directory:true, multiple:false, title:'3db-Projektbibliothek auswählen'});
     if (typeof selected !== 'string') return;
     if (migrate && !window.confirm('Die Bibliothek in den leeren Zielordner übernehmen? Schließe vorher weitere 3db-Fenster und Programme, die diese Projektdateien bearbeiten. Der bisherige Ordner bleibt als Rückfallkopie erhalten.')) return;
     if (migrate) setMovingLibrary(true);
     const target = await invoke<string>('set_next_library', {path:selected, migrate});
     setNextLibrary(target);
     if (migrate) setMovedLibrary(target);
     setError('');
   } catch (error) { setError(String(error)); } finally { setMovingLibrary(false); }
 };
 const load=async()=>{try{setProjects(await invoke<Project[]>('list_projects'));setLibraryPath(await invoke<string>('get_library_path'));setError('')}catch(e){setError(String(e))}};
 useEffect(()=>{void load()},[]);
 useEffect(()=>{let active=true;Promise.all(projects.map(async p=>[p.id,await invoke<ProjectDetails>('get_project_details',{id:p.id})] as const)).then(v=>{if(active){setCategories(Object.fromEntries(v.map(([id,d])=>[id,d.category])));setPublicationLinks(Object.fromEntries(v.map(([id,d])=>[id,d.publications||{makerworld:d.makerworldUrl||''}])))}}).catch(()=>{});return()=>{active=false}},[projects]);
 const current=projects.find(p=>p.id===chosen)||null;
 const nextLabel=useMemo(()=>nextVersion(versions,versionKind),[versions,versionKind]);
 const [details,setDetails]=useState<ProjectDetails>(blankDetails),[detailsOpen,setDetailsOpen]=useState(false),[detailsBusy,setDetailsBusy]=useState(false);
 const [globalRequirements,setGlobalRequirements]=useState<Requirement[]>([]);
 const [requirementsBusy,setRequirementsBusy]=useState(false);
 const [layoutColumns,setLayoutColumns]=useState<1|2>(()=>localStorage.getItem('3db.layout.columns')==='1'?1:2);
 const [panels,setPanels]=useState<PanelConfig[]>(()=>{try{const raw=JSON.parse(localStorage.getItem('3db.layout.panels')||'null');if(!Array.isArray(raw))return defaultPanels;const entries=raw.filter((r:any)=>defaultPanels.some(p=>p.id===r.id)).map((r:any)=>({id:r.id as PanelId,visible:r.visible!==false,column:(r.column===2?2:1) as 1|2}));const oldDefault=entries.length===8&&entries.every((p:any,i:number)=>p.id===defaultPanels[i].id&&p.visible&&p.column===(i===7?2:1));return oldDefault?defaultPanels:[...entries,...defaultPanels.filter(p=>!entries.some((x:any)=>x.id===p.id))]}catch{return defaultPanels}});
 const pointerDrag=useRef<{id:PanelId;pointerId:number;startX:number;startY:number;active:boolean;target?:PanelId;column?:1|2}|null>(null);
 const [dragPanel,setDragPanel]=useState<PanelId|null>(null);
 useEffect(()=>{localStorage.setItem('3db.layout.columns',String(layoutColumns))},[layoutColumns]);
 useEffect(()=>{localStorage.setItem('3db.layout.panels',JSON.stringify(panels))},[panels]);
 useEffect(()=>{void invoke<Requirement[]>('get_global_file_requirements').then(setGlobalRequirements).catch(e=>setError(String(e)))},[]);
 const changeRequirement=async(kind:string,required:boolean)=>{setRequirementsBusy(true);try{const v=await invoke<Requirement[]>('set_global_file_requirement',{kind,required});setGlobalRequirements(v);await refreshCheckSummaries();if(chosen)await refreshChecklist(chosen)}catch(e){setError(String(e))}finally{setRequirementsBusy(false)}};
 const editPanel=(id:PanelId,change:Partial<PanelConfig>)=>setPanels(old=>old.map(p=>p.id===id?{...p,...change}:p));
 const movePanel=(id:PanelId,direction:-1|1)=>setPanels(old=>{const item=old.find(p=>p.id===id);if(!item)return old;const ids=old.filter(p=>layoutColumns===1||p.column===item.column);const i=ids.findIndex(p=>p.id===id);const target=ids[i+direction];if(!target)return old;const copy=[...old],a=copy.findIndex(p=>p.id===id),b=copy.findIndex(p=>p.id===target.id);[copy[a],copy[b]]=[copy[b],copy[a]];return copy});
 const [dragTarget,setDragTarget]=useState<string|null>(null);
 const placePanel=(moving:PanelId, column:1|2, before?:PanelId)=>{
  setPanels(old=>{
   const entry=old.find(p=>p.id===moving);if(!entry)return old;
   const rest=old.filter(p=>p.id!==moving);
   // Keep the destination column contiguous in the saved panel order.
   const targetIndex=before?rest.findIndex(p=>p.id===before):-1;
   let insertAt=targetIndex;
   if(insertAt<0){const last=rest.map((p,i)=>p.column===column?i:-1).filter(i=>i>=0).pop();insertAt=last===undefined?rest.length:last+1}
   rest.splice(insertAt,0,{...entry,column});
   return rest;
  });setDragPanel(null);setDragTarget(null);
 };
 // Pointer-based panel drag is deliberately separate from Tauri's native OS file drag/drop.
 // HTML5 draggable is unreliable inside WebView2 when native OS file drops are enabled.
 const beginLayoutDrag=(e:React.PointerEvent<HTMLButtonElement>,id:PanelId)=>{
  if(e.button!==0)return;
  e.preventDefault();e.currentTarget.setPointerCapture(e.pointerId);
  pointerDrag.current={id,pointerId:e.pointerId,startX:e.clientX,startY:e.clientY,active:false};
 };
 const updateLayoutDrag=(e:React.PointerEvent<HTMLButtonElement>)=>{
  const drag=pointerDrag.current;if(!drag||drag.pointerId!==e.pointerId)return;
  if(!drag.active&&Math.hypot(e.clientX-drag.startX,e.clientY-drag.startY)<5)return;
  if(!drag.active){drag.active=true;setDragPanel(drag.id)}
  // elementFromPoint works even while the grip owns pointer capture.
  const elem=document.elementFromPoint(e.clientX,e.clientY) as HTMLElement|null;
  const item=elem?.closest<HTMLElement>('[data-layout-item]');
  const col=elem?.closest<HTMLElement>('[data-layout-column]');
  const target=item?.dataset.layoutItem as PanelId|undefined;
  const column=Number(col?.dataset.layoutColumn) as 1|2;
  drag.target=target&&target!==drag.id?target:undefined;
  drag.column=(column===1||column===2)?column:undefined;
  setDragTarget(drag.target|| (drag.column?'column'+drag.column:null));
 };
 const finishLayoutDrag=(e:React.PointerEvent<HTMLButtonElement>)=>{
  const drag=pointerDrag.current;if(!drag||drag.pointerId!==e.pointerId)return;
  if(drag.active&&drag.column){placePanel(drag.id,drag.column,drag.target)}
  pointerDrag.current=null;setDragPanel(null);setDragTarget(null);
 };
 const cancelLayoutDrag=()=>{pointerDrag.current=null;setDragPanel(null);setDragTarget(null)};
 const [checkOpen,setCheckOpen]=useState(false),[checkInfo,setCheckInfo]=useState<CheckResult|null>(null),[checkTask,setCheckTask]=useState(''),[checkBusy,setCheckBusy]=useState(false);
 const [checkSummaries,setCheckSummaries]=useState<Record<string,CheckSummary>>({}),[completenessFilter,setCompletenessFilter]=useState('all');
 const refreshCheckSummaries=async()=>{
   const summaries=await invoke<CheckSummary[]>('list_completeness_summaries');
   setCheckSummaries(Object.fromEntries(summaries.map(x=>[x.projectId,x])));
 };
 const refreshChecklist=async(id:string)=>{
   const value=await invoke<CheckResult>('get_project_completeness',{id});setCheckInfo(value);
   setCheckSummaries(s=>({...s,[id]:value.summary}));
 };
 const editCheck=async(rule:CheckItem,field:'required'|'completed',value:boolean)=>{
   if(!chosen)return;setCheckBusy(true);setError('');
   try{const next=await invoke<CheckResult>('set_check_rule',{id:chosen,ruleId:rule.id,required:field==='required'?value:rule.required,completed:field==='completed'?value:rule.completed});setCheckInfo(next);setCheckSummaries(s=>({...s,[chosen]:next.summary}));}
   catch(e){setError(String(e))}finally{setCheckBusy(false)}
 };
 const addTask=async()=>{
   if(!chosen||!checkTask.trim())return;setCheckBusy(true);setError('');
   try{const next=await invoke<CheckResult>('add_check_task',{id:chosen,label:checkTask.trim()});setCheckInfo(next);setCheckSummaries(s=>({...s,[chosen]:next.summary}));setCheckTask('')}
   catch(e){setError(String(e))}finally{setCheckBusy(false)}
 };
 const deleteTask=async(ruleId:string)=>{
   if(!chosen||!window.confirm('Diese Aufgabe aus der Checkliste entfernen?'))return;setCheckBusy(true);
   try{const next=await invoke<CheckResult>('delete_check_task',{id:chosen,ruleId});setCheckInfo(next);setCheckSummaries(s=>({...s,[chosen]:next.summary}));}
   catch(e){setError(String(e))}finally{setCheckBusy(false)}
 };
 const [categoryFilter,setCategoryFilter]=useState('all'),[categories,setCategories]=useState<Record<string,string>>({});
 const [publicationLinks,setPublicationLinks]=useState<Record<string,PublicationUrls>>({});

 useEffect(()=>{
   if(!chosen){setDetails(blankDetails);setDetailsOpen(false);setChanges([]);setVersions([]);setVariantInfo({variants:[],links:[]});setExpandedVersion(null);setFileHistory({});return;}
   setDetails(blankDetails);setFiles([]);setFileHistory({});setChanges([]);setVersions([]);setVariantInfo({variants:[],links:[]});
   setDetailsOpen(false);setCheckOpen(false);setCheckInfo(null);setCheckTask('');
   setExpandedVersion(null);setEditVariant(null);setVariantName('');setVariantDesc('');
   let cancelled=false;let running=false;
   const scan=async()=>{if(running)return;running=true;try{
      const [result,list]=await Promise.all([invoke<ScanResult>('scan_project_changes',{id:chosen}),invoke<ProjectFile[]>('list_project_files',{id:chosen})]);
      if(!cancelled){setChanges(result.changes);setFiles(list);void refreshChecklist(chosen).catch(()=>{});void refreshHistory(chosen,list.map(f=>f.relativePath)).catch(e=>{if(!cancelled)setError(String(e))})}
   }catch(e){if(!cancelled)setError(String(e))}finally{running=false}};
   void scan();void invoke<ProjectDetails>('get_project_details',{id:chosen}).then(v=>{if(!cancelled)setDetails(v)}).catch(e=>{if(!cancelled)setError(String(e))});void invoke<VariantOverview>('list_project_variants',{id:chosen}).then(v=>{if(!cancelled)setVariantInfo(v)}).catch(e=>{if(!cancelled)setError(String(e))});void invoke<VersionInfo[]>('list_project_versions',{id:chosen}).then(v=>{if(!cancelled)setVersions(v)}).catch(e=>{if(!cancelled)setError(String(e))});const timer=window.setInterval(()=>void scan(),15000);
   return()=>{cancelled=true;window.clearInterval(timer)};
 },[chosen]);
 const refreshHistory=async(id:string, paths:string[])=>{
  const entries=await Promise.all(paths.map(async path=>[path,await invoke<FileRevision[]>('list_file_revisions',{id,relativePath:path})] as const));
  setFileHistory(Object.fromEntries(entries));
 };
 const importDropped=async(id:string,paths:string[])=>{
  if(!paths.length)return;
  if(!window.confirm(`${paths.length} Datei(en) in das Projekt kopieren?\n\nBei gleichem Dateinamen wird die vorhandene Datei zuerst historisiert und anschließend ersetzt. Die externen Originaldateien bleiben unberührt.`))return;
  setDropBusy(true);setError('');
  try{
   const result=await invoke<FileImportResult>('import_project_files',{id,sourcePaths:paths});
   setNotice(`Import: ${result.imported.length} neu, ${result.replaced.length} ersetzt (alte Stände gesichert), ${result.unchanged.length} unverändert.`);
   const next=await invoke<ProjectFile[]>('list_project_files',{id});setFiles(next);
   await refreshHistory(id,next.map(x=>x.relativePath));
   const changes=await invoke<ScanResult>('scan_project_changes',{id});setChanges(changes.changes);
   await load();await refreshChecklist(id);
  }catch(e){setError(String(e))}finally{setDropBusy(false);setDragOver(false)}
 };
 // Tauri's native OS drop event returns real Windows paths, not browser File objects.
 useEffect(()=>{
  if(!chosen)return;
  let disposed=false;let stop:(()=>void)|undefined;
  getCurrentWebview().onDragDropEvent(e=>{
   if(disposed)return;
   if(e.payload.type==='enter'||e.payload.type==='over')setDragOver(true);
   if(e.payload.type==='leave')setDragOver(false);
   if(e.payload.type==='drop') {setDragOver(false);void importDropped(chosen,e.payload.paths);}
  }).then(unlisten=>{if(disposed)unlisten();else stop=unlisten}).catch(e=>setError(String(e)));
  return()=>{disposed=true;stop?.();setDragOver(false)};
 },[chosen]);
 const refreshVariants=async(id:string)=>setVariantInfo(await invoke<VariantOverview>('list_project_variants',{id}));
 const saveVariant=async()=>{
  if(!chosen||!variantName.trim())return;
  setVariantBusy(true);setError('');
  try{
   const params={id:chosen,name:variantName.trim(),description:variantDesc.trim()};
   const result=editVariant?await invoke<VariantOverview>('update_variant',{...params,variantId:editVariant}):await invoke<VariantOverview>('create_variant',params);
   setVariantInfo(result);setVariantName('');setVariantDesc('');setEditVariant(null);
   setNotice(editVariant?'Variante aktualisiert.':'Variante angelegt. Gemeinsame Projektdateien bleiben erhalten.');
  }catch(e){setError(String(e))}finally{setVariantBusy(false)}
 };
 const removeVariant=async(id:string,variantId:string,name:string)=>{
  if(!window.confirm(`Variante „${name}“ löschen? Die Projektdateien und Dateihistorien bleiben erhalten.`))return;
  try{setVariantInfo(await invoke<VariantOverview>('delete_variant',{id,variantId}));setNotice('Variante gelöscht, keine Projektdateien gelöscht.')}catch(e){setError(String(e))}
 };
 const assignVariant=async(id:string,path:string,variantId:string,checked:boolean)=>{
  const ids=variantInfo.links.filter(x=>x.relativePath===path).map(x=>x.variantId);
  const next=checked?[...ids,variantId]:ids.filter(v=>v!==variantId);
  setVariantBusy(true);setError('');
  try{setVariantInfo(await invoke<VariantOverview>('set_file_variants',{id,relativePath:path,variantIds:next}))}
  catch(e){setError(String(e));await refreshVariants(id).catch(()=>{})}
  finally{setVariantBusy(false)}
 };
 const restoreRevision=async(id:string,revisionId:string)=>{
  if(!window.confirm('Diesen Dateistand als zusätzliche Kopie im Projektverzeichnis ablegen? Die aktuelle Datei bleibt unverändert.'))return;
  try{
   const path=await invoke<string>('recover_file_revision',{id,revisionId});
   setNotice(`Wiederherstellungskopie erstellt: ${path}`);
   setFiles(await invoke<ProjectFile[]>('list_project_files',{id}));
  }catch(e){setError(String(e))}
 };
 const scanNow=async()=>{if(!chosen)return;setScanBusy(true);try{const result=await invoke<ScanResult>('scan_project_changes',{id:chosen});setChanges(result.changes);setFiles(await invoke<ProjectFile[]>('list_project_files',{id:chosen}));await refreshHistory(chosen,(await invoke<ProjectFile[]>('list_project_files',{id:chosen})).map(f=>f.relativePath))}catch(e){setError(String(e))}finally{setScanBusy(false)}};
 const acknowledge=async()=>{if(!chosen)return;setScanBusy(true);try{await invoke('acknowledge_project_changes',{id:chosen});setChanges([]);setNotice('Aktueller Dateistand als Vergleichsbasis übernommen. Dies ist noch keine Versionsfreigabe.')}catch(e){setError(String(e))}finally{setScanBusy(false)}};
 const releaseVersion=async()=>{
   if(!chosen)return;
   setVersionBusy(true);setError('');
   try{
     const result=await invoke<VersionResult>('create_project_version',{id:chosen,kind:versionKind,description:versionDescription.trim()});
     const next=await invoke<VersionInfo[]>('list_project_versions',{id:chosen});
     setVersions(next);setExpandedVersion(null);setSnapshotFiles([]);
     setVersionDescription('');
     setNotice('Version '+result.version.label+' mit '+result.files.length+' Dateien als unveränderlicher Snapshot gespeichert. Der Änderungsmonitor bleibt davon unabhängig.');
   }catch(e){setError(String(e))}finally{setVersionBusy(false)}
 };
 const toggleVersion=async(id:string)=>{
   if(expandedVersion===id){setExpandedVersion(null);return}
   try{const v=await invoke<VersionFile[]>('list_version_files',{versionId:id});setSnapshotFiles(v);setExpandedVersion(id)}catch(e){setError(String(e))}
 };
 const [fileType, setFileType] = useState<FileFilter>('all');
 const [recentOnly, setRecentOnly] = useState(false);
 const [fileIndex, setFileIndex] = useState<Record<string, ProjectFile[]>>({});
 const [indexBusy, setIndexBusy] = useState(false);
 const [indexRevision, setIndexRevision] = useState(0);
 const [savedFilters, setSavedFilters] = useState(readSavedFilters);
 const [activeFilter, setActiveFilter] = useState('');
 const [fileMatch, setFileMatch] = useState<{projectId:string; path:string} | null>(null);
 const [backupBusy, setBackupBusy] = useState(false);
 const [bambuPath, setBambuPath] = useState(() => localStorage.getItem('3db.bambuExecutable') || '');
 const projectIndexKey = JSON.stringify(projects.map(project => project.id));
 useEffect(() => {
   if (page !== 'projects' || chosen) return;
   let active = true;
   setIndexBusy(true);
   const ids: string[] = JSON.parse(projectIndexKey);
   void invoke<Record<string, ProjectFile[]>>('project_file_index', {ids}).then(index => {
     if (active) setFileIndex(index);
   }).catch(error => {if (active) setError(String(error));})
     .finally(() => {if (active) setIndexBusy(false);});
   return () => {active = false;};
 }, [page, chosen, projectIndexKey, indexRevision]);
 useEffect(() => {
   if (chosen && fileMatch?.projectId === chosen) {setDetailTab('Dateien'); selectProjectFile(fileMatch.path);}
 }, [chosen, fileMatch]);
 function selectSavedFilter(value: string) {
   setActiveFilter(value);
   const preset = value.startsWith('built:') ? builtInFilters[Number(value.slice(6))]
     : value.startsWith('saved:') ? savedFilters[Number(value.slice(6))] : undefined;
   setSearch(preset?.query ?? ''); setFilter(preset?.status ?? 'all');
   setCategoryFilter(preset?.category ?? 'all'); setCompletenessFilter(preset?.completeness ?? 'all');
   setIncludeArchived(preset?.archived ?? false); setFileType(preset?.fileType ?? 'all');
   setRecentOnly(preset?.recent ?? false);
 }
 function saveSearchFilter() {
   const name = window.prompt('Name für diese Filteransicht')?.trim().slice(0, 100);
   if (!name) return;
   const preset = {name, query:search, status:filter, category:categoryFilter,
     completeness:completenessFilter, archived:includeArchived, fileType, recent:recentOnly};
   const existing = savedFilters.findIndex(item => item.name.toLowerCase() === name.toLowerCase());
   if (existing >= 0 && !window.confirm('Die gespeicherte Filteransicht ersetzen?')) return;
   const next = [...savedFilters];
   const index = existing >= 0 ? existing : next.length;
   next[index] = preset;
   localStorage.setItem('3db.projectFilters', JSON.stringify(next));
   setSavedFilters(next); setActiveFilter('saved:' + index);
 }
 function removeSearchFilter() {
   if (!activeFilter.startsWith('saved:')) return;
   const next = savedFilters.filter((_, index) => index !== Number(activeFilter.slice(6)));
   localStorage.setItem('3db.projectFilters', JSON.stringify(next));
   setSavedFilters(next); setActiveFilter('');
 }
 async function chooseBambu() {
   const path = await open({multiple:false, title:'bambu-studio.exe auswählen', filters:[{name:'Windows-Programm',extensions:['exe']}]});
   if (typeof path !== 'string') return null;
   if (!/(^|[\\/])bambu-studio\.exe$/i.test(path)) throw Error('Bitte die Datei bambu-studio.exe auswählen.');
   localStorage.setItem('3db.bambuExecutable', path);
   setBambuPath(path);
   return path;
 }
 async function openInBambu(id: string, relativePath: string) {
   try {
     const executable = bambuPath || await chooseBambu();
     if (executable) await invoke('open_model_in_bambu', {id, relativePath, executable});
   } catch (error) {setError(String(error));}
 }
 const fileTypes = useMemo(() => [...new Set([
   '3mf', 'stl', 'obj', ...Object.values(fileIndex).flatMap(files => files.map(file => file.extension.toLowerCase())),
   ...(!['all','missing3mf'].includes(fileType) ? [fileType] : []),
 ])].filter(type => type && type !== 'all').sort(), [fileIndex, fileType]);
 const query = search.trim().toLowerCase();
 const matches = useMemo(() => new Map(projects.map(project =>
   [project.id, matchingFiles(fileIndex[project.id] ?? [], query, fileType)])),
   [projects, fileIndex, query, fileType]);
 const visible = projects.filter(project => (includeArchived || !project.archived)
   && (filter === 'all' || project.status === filter)
   && (categoryFilter === 'all' || categories[project.id] === categoryFilter)
   && (completenessFilter === 'all' || (checkSummaries[project.id]
     && checkSummaries[project.id].complete === (completenessFilter === 'complete')))
   && (!recentOnly || Date.parse(project.updatedAt) >= Date.now() - 7 * 86400000)
   && acceptsFileType(fileIndex[project.id], fileType)
   && (!query || [project.name, project.description, categories[project.id] || '', ...project.tags]
     .join(' ').toLowerCase().includes(query) || !!matches.get(project.id)?.length));
 const active=projects.filter(p=>!p.archived);
 const dashboard=active.filter(p=>dashboardFilter==='all'||p.status===dashboardFilter);
 const counts={all:active.length,working:active.filter(p=>p.status==='working').length,finished:active.filter(p=>p.status==='finished').length,idea:active.filter(p=>p.status==='idea').length};
 const pickImportFolder=async()=>{
   try {
    const chosenDir=await open({directory:true,multiple:false,title:'Bestehenden Projektordner auswählen'});
    if(typeof chosenDir !== 'string')return;
    setImportSource(chosenDir);setImportMappings([]);setImportPreview(null);setError('');
    setImportBusy(true);
    const info=await invoke<ImportPreview>('preview_project_import',{sourceDir:chosenDir,mappings:[]});
    setImportPreview(info);setImportData({...defaultInput,name:info.suggestedName});setImportTagsText('');
   }catch(e){setError(String(e))}finally{setImportBusy(false)}
 };
 const updateImportMapping=async(path:string,category:string,targetName:string|null)=>{
   if(!importSource)return;
   const previous=importMappings.filter(m=>m.sourceRelativePath!==path);
   const next=[...previous,{sourceRelativePath:path,category,targetName}];
   setImportMappings(next);setImportBusy(true);
   try{setImportPreview(await invoke<ImportPreview>('preview_project_import',{sourceDir:importSource,mappings:next}));setError('')}
   catch(e){setError(String(e))}finally{setImportBusy(false)}
 };
 const commitImport=async()=>{
   if(!importPreview||importPreview.conflicts.length||!importData.name.trim()||importBusy)return;
   if(!window.confirm(`${importPreview.entries.length} Dateien aus dem ausgewählten Ordner als neues Projekt „${importData.name}“ kopieren? Der ursprüngliche Ordner bleibt unverändert.`))return;
   setImportBusy(true);setError('');
   try{
     const created=await invoke<Project>('import_existing_project',{sourceDir:importSource,input:{...importData,tags:parseTags(importTagsText)},mappings:importMappings,expectedEntries:importPreview.entries.map(e=>`${e.sourceRelativePath}|${e.targetRelativePath}|${e.sizeBytes}`)});
     await load();setChosen(created.id);setPage('projects');setImportPreview(null);setImportMappings([]);
     setNotice(`${created.fileCount} Dateien als Projekt „${created.name}“ importiert. Originale unverändert.`);
   }catch(e){setError(String(e))}finally{setImportBusy(false)}
 };
 const action=async(name:string,args:Record<string, unknown>,ok?:string)=>{try{setBusy(true);setError('');await invoke(name,args);await load();if(ok)setNotice(ok)}catch(e){setError(String(e))}finally{setBusy(false)}};
 const startEdit=(p:Project)=>{setForm({name:p.name,description:p.description,status:p.status,tags:p.tags});setFormTagsText(p.tags.join(', '));setModal('edit')};
 const submit=async(e:React.FormEvent)=>{e.preventDefault();if(!form.name.trim())return;const input={...form,tags:parseTags(formTagsText)};setBusy(true);setError('');try{
    if(modal==='new'){const p=await invoke<Project>('create_project',{input});await load();setFileMatch(null);setChosen(p.id);setPage('projects');setNotice('Projekt und Ordner wurden angelegt.');}
    else if(current){await invoke('update_project',{id:current.id,input,archived:current.archived});await load();setNotice('Projekt gespeichert.');}
    setModal(null);
   }catch(e){setError(String(e))}finally{setBusy(false)} };
 const saveDetails=async()=>{
  if(!current)return;setDetailsBusy(true);setError('');
  try{const saved=await invoke<ProjectDetails>('save_project_details',{id:current.id,details});setDetails(saved);setNotice('Projektmetadaten gespeichert.');setCategories(old=>({...old,[current.id]:saved.category}));setPublicationLinks(old=>({...old,[current.id]:saved.publications||{makerworld:saved.makerworldUrl||''}}));}
  catch(e){setError(String(e))}finally{setDetailsBusy(false)}
 };
 const openPublication=(platform:PublicationPlatform,url:string)=>{void invoke('open_publication_page',{platform,url}).catch(e=>setError(String(e)))};
 const card=(p:Project)=><button className={'project-card '+(!showPreviews?'compact':'')} key={p.id} onClick={()=>{setFileMatch(null);setChosen(p.id);setPage('projects');setNotice('')}}>
   {showPreviews&&<ProjectModelCover key={p.updatedAt+":"+p.fileCount+":"+(previewRevision[p.id]??0)} projectId={p.id}><span className="cover-symbol">{p.status==='finished'?'◈':p.status==='working'?'⬡':'◇'}</span><span className="cover-type">{p.fileCount} Dateien</span></ProjectModelCover>}
   <PublicationMarks urls={publicationLinks[p.id]||{}}/><div className="card-content"><div className="card-title">{p.name}</div>{!showPreviews&&<p className="description">{p.description||'Keine Beschreibung'}</p>}
   <div className="card-bottom">{checkSummaries[p.id]&&<span className={"tag completeness-tag "+(checkSummaries[p.id].complete?"complete":"incomplete")}>{checkSummaries[p.id].percent}% vollständig</span>}{categories[p.id]&&<span className="tag">{categories[p.id]}</span>}<span className={'status '+p.status}>{statusNames[p.status]}</span><span className="muted">{date(p.updatedAt)}</span></div>
   <div className="tags">{p.tags.slice(0,3).map(t=><span className="tag" key={t}>{t}</span>)}{!showPreviews&&<span className="muted">{p.fileCount} Dateien</span>}</div></div></button>;
 return <div className={'app '+(dark?'dark':'light')}>
   <aside className="sidebar"><div className="logo"><span>⬡</span> 3db</div>
    <button className={'nav '+(page==='dashboard'&&!chosen?'active':'')} onClick={()=>{setChosen(null);setPage('dashboard')}}><LayoutDashboard size={18}/> Dashboard</button>
    <button className={'nav '+(page==='projects'?'active':'')} onClick={()=>{setChosen(null);setPage('projects')}}><Library size={18}/> Projekte</button>
    <button className={'nav '+(page==='import'?'active':'')} onClick={()=>{setChosen(null);setPage('import')}}><FolderInput size={18}/> Projekt importieren</button>
    <button className={'nav bottom '+(page==='settings'?'active':'')} onClick={()=>{setChosen(null);setPage('settings')}}><Settings size={18}/> Einstellungen</button>
    <span className="version">3db {appVersion}</span>
   </aside>
   <main className="main">
    {error&&<div className="alert error"><span>{error}</span><button onClick={()=>setError('')} aria-label="Fehlermeldung schließen"><X size={16}/></button></div>}
    {notice&&<div className="alert notice"><span>{notice}</span><button onClick={()=>setNotice('')} aria-label="Hinweis schließen"><X size={16}/></button></div>}
    {current? <>
      <div className="top project-detail-header">
        <div className="project-heading-copy">
          <button className="back" onClick={()=>{setFileMatch(null);setChosen(null)}}><ArrowLeft size={16}/> Zurück zu Projekten</button>
          <h1>{current.name}</h1>
          {current.description&&<p>{current.description}</p>}
          {(current.tags.length>0||changes.length>0)&&<div className="tags">
            {current.tags.map(tag=><span className="tag" key={tag}>{tag}</span>)}
            {changes.length>0&&<button className="btn tiny" onClick={()=>{
              if(classicDetails) document.getElementById('project-file-changes')?.scrollIntoView({block:'nearest'});
              else setDetailTab('Versionen');
            }}>{changes.length} Dateiänderungen</button>}
          </div>}
        </div>
        <div className="project-heading-aside">
          <div className="buttons">
            <button className="btn" onClick={()=>startEdit(current)}>Bearbeiten</button>
            <button className="btn primary" disabled={busy} onClick={()=>void action('open_project_folder',{id:current.id})}><FolderOpen size={16}/> Projektordner öffnen</button>
          </div>
          {(()=>{
            const checklist = checkInfo?.summary.projectId===current.id ? checkInfo : null;
            const summary = checklist?.summary ?? checkSummaries[current.id];
            const missing = checklist?.items.filter(item=>item.required&&!item.completed) ?? [];
            const fileLabels = {stl:'STL-Datei fehlt','3mf':'3MF-Datei fehlt',image:'Projektbild fehlt',pdf:'PDF-Dokumentation fehlt'};
            return <div className="project-status-panel">
              <div className="project-status-line"><span className="muted">Projektstatus</span><span className={'status '+current.status}>{statusNames[current.status]}</span></div>
              {summary&&summary.total>0&&<>
                <div className="project-status-line"><span className="muted">Vollständigkeit</span><strong>{summary.done} von {summary.total} erfüllt</strong></div>
                <progress aria-label="Vollständigkeit der Pflichtpunkte" max={summary.total} value={summary.done}/>
              </>}
              {missing.length>0&&<button type="button" className="project-pending" onClick={()=>{
                if(classicDetails) document.getElementById('project-checklist')?.scrollIntoView({block:'nearest'});
                else setDetailTab('Details');
                setCheckOpen(true);
              }}>{missing.slice(0,2).map(item=>item.ruleType==='task'?item.label:fileLabels[item.ruleType]).join(' · ')}{missing.length>2?' …':''}</button>}
            </div>;
          })()}
        </div>
      </div>
      {(()=>{
       const blocks:Record<PanelId,React.ReactNode>={
        changes: (<section id="project-file-changes" className="panel change-panel"><div className="panel-heading"><div><h2>Dateiänderungen {changes.length>0&&<span className="change-counter">{changes.length}</span>}</h2><p>Automatischer Abgleich alle 15 Sekunden mit dem zuletzt bestätigten Dateistand. Unabhängig von freigegebenen Snapshots.</p></div><div className="buttons"><button className="btn" disabled={scanBusy} onClick={()=>void scanNow()}><RotateCw size={15}/> Prüfen</button><button className="btn" disabled={scanBusy||changes.length===0} onClick={()=>void acknowledge()}>Änderungen als geprüft markieren</button></div></div>{changes.length?changes.map(c=><div className="file-row" key={c.relativePath}><div className="file-meta"><File size={16}/><div><strong>{c.relativePath}</strong><small>{c.kind==='added'?'Neu hinzugefügt':c.kind==='modified'?'Inhalt verändert':'Datei fehlt'}</small></div></div><span className={'file-change '+c.kind}>{c.kind==='added'?'Neu':c.kind==='modified'?'Geändert':'Fehlt'}</span></div>):<div className="muted">Keine unbestätigten Dateiänderungen.</div>}</section>),
        versions: (<section className="panel snapshot-panel">
       <div className="panel-heading"><div><h2><GitBranch size={18}/> Versionsverwaltung</h2></div></div>
       <details className="project-inline-form"><summary>Version freigeben</summary><div className="version-create"><label>Änderungstyp<select value={versionKind} onChange={e=>setVersionKind(e.target.value as VersionBump)}><option value="minor">Minor (+0.1)</option><option value="major">Major (+1.0)</option></select></label><label>Nächste Versionsnummer<input value={nextLabel} readOnly aria-label="Automatisch berechnete Versionsnummer" title="Wird automatisch aus bisherigen gültigen Versionen ermittelt"/></label><label>Beschreibung (optional)<input value={versionDescription} maxLength={2000} placeholder="Was ist neu?" onChange={e=>setVersionDescription(e.target.value)}/></label><button className="btn primary" disabled={versionBusy} onClick={()=>void releaseVersion()}><Save size={16}/> {versionBusy?'Sichere…':'Version freigeben'}</button></div>

       </details><ProjectVersionComparison key={current.id} versions={versions}/><h3>Versionshistorie ({versions.length})</h3>
       {versions.length?versions.map(v=><div className="version-entry" key={v.id}><button className="version-entry-head" onClick={()=>void toggleVersion(v.id)}><div><strong>{v.label}</strong><small>{date(v.createdAt)} · {v.fileCount} Dateien · {bytes(v.totalSizeBytes)}</small>{v.description&&<small>{v.description}</small>}</div>{expandedVersion===v.id?<ChevronUp size={17}/>:<ChevronDown size={17}/>}</button>{expandedVersion===v.id&&<div className="version-files">{snapshotFiles.map(f=><div className="version-file" key={f.relativePath}><span>{f.relativePath}</span><small>{bytes(f.sizeBytes)} · SHA-256 {f.sha256.slice(0,12)}…</small></div>)}</div>}</div>):<p className="muted">Noch keine freigegebene Version vorhanden.</p>}
      </section>),
        completeness: (<section id="project-checklist" className="panel metadata-panel checklist-panel">
       <div className="panel-heading"><div><h2>Vollständigkeit {checkInfo&&<span className="change-counter">{checkInfo.summary.percent}%</span>}</h2></div><button className="btn" aria-expanded={checkOpen} onClick={()=>{setCheckOpen(v=>!v);if(!checkOpen)void refreshChecklist(current.id).catch(e=>setError(String(e)))}}>{checkOpen?<ChevronUp size={15}/>:<ChevronDown size={15}/>} {checkOpen?'Einklappen':'Aufklappen'}</button></div>
       {checkOpen&&(checkInfo?<>
        <div className="completeness-progress"><div className="completeness-track"><span style={{width:checkInfo.summary.percent+'%'}}/></div><strong>{checkInfo.summary.done} / {checkInfo.summary.total} Pflichtpunkte erfüllt</strong></div>
        <p className="muted">Dateitypen werden automatisch geprüft. Pflichtdateien legst du unter Einstellungen fest. Eigene Aufgaben können hier als Pflicht markiert werden.</p>
        {checkInfo.items.map(item=><div key={item.id} className="checklist-item">
         <span className={"checkstate "+(item.completed?'done':'missing')}>{item.completed?'✓':'○'}</span>
         <div className="checklist-label"><strong>{item.label}</strong><small>{item.ruleType==='task'?'Manuelle Aufgabe':item.matchedFiles.length?item.matchedFiles.length+' passende Datei(en): '+item.matchedFiles.slice(0,2).join(', ')+(item.matchedFiles.length>2?' …':''):'Keine passende Datei gefunden'}</small></div>
         {item.ruleType==='task'&&<label className="checklist-small"><input type="checkbox" disabled={checkBusy} checked={item.completed} onChange={e=>void editCheck(item,'completed',e.target.checked)}/> Erledigt</label>}
         {item.ruleType==='task'?<label className="checklist-small"><input type="checkbox" disabled={checkBusy} checked={item.required} onChange={e=>void editCheck(item,'required',e.target.checked)}/> Pflicht</label>:<span className="muted">{item.required?'Pflichtdatei':'Optional'}</span>}
         {item.ruleType==='task'&&<button className="btn tiny" disabled={checkBusy} onClick={()=>void deleteTask(item.id)}>Entfernen</button>}
        </div>)}
        <div className="checklist-add"><input maxLength={160} value={checkTask} onChange={e=>setCheckTask(e.target.value)} placeholder="Weitere Aufgabe, z. B. Testdruck dokumentieren" onKeyDown={e=>{if(e.key==='Enter')void addTask()}}/><button className="btn" disabled={checkBusy||!checkTask.trim()} onClick={()=>void addTask()}><Plus size={15}/> Aufgabe hinzufügen</button></div>
        <p className="muted">Die Checkliste wird in SQLite gespeichert. Die Erfüllung von Datei-Anforderungen wird aus dem aktuellen Projektordner berechnet; Dateien werden nicht verändert.</p>
       </>:<p className="muted">Lade Checkliste…</p>)}
      </section>),
        metadata: (<section className="panel metadata-panel">
       <div className="panel-heading"><div><h2>Projektmetadaten</h2><p>Kategorie, Autor, Lizenz und Herkunft für dieses Projekt. Alle Angaben sind optional.</p></div><button className="btn" aria-expanded={detailsOpen} onClick={()=>setDetailsOpen(v=>!v)}>{detailsOpen?<ChevronUp size={15}/>:<ChevronDown size={15}/>} {detailsOpen?'Einklappen':'Aufklappen'}</button></div>
       {detailsOpen&&<><div className="metadata-grid">
         <label>Kategorie<input maxLength={120} value={details.category} placeholder="z. B. Funktionsteil" onChange={e=>setDetails(v=>({...v,category:e.target.value}))}/></label>
         <label>Autor / Ersteller<input maxLength={120} value={details.author} placeholder="Optional" onChange={e=>setDetails(v=>({...v,author:e.target.value}))}/></label>
         <label>Lizenz<input maxLength={120} value={details.license} placeholder="z. B. CC BY 4.0" onChange={e=>setDetails(v=>({...v,license:e.target.value}))}/></label>
         <label>Quelle (URL)<input maxLength={1000} type="url" value={details.sourceUrl} placeholder="https://…" onChange={e=>setDetails(v=>({...v,sourceUrl:e.target.value}))}/></label>
          {publicationPlatforms.map(platform=><label key={platform.key}>{platform.label} (Modelllink)<input maxLength={1000} type="url" value={details.publications?.[platform.key]||''} placeholder={platform.placeholder} onChange={e=>setDetails(v=>({...v,publications:{...v.publications,[platform.key]:e.target.value},...(platform.key==='makerworld'?{makerworldUrl:e.target.value}:{})}))}/></label>)}
       </div><div className="buttons end">{publicationPlatforms.filter(p=>!!details.publications?.[p.key]?.trim()).map(platform=><button key={platform.key} className="btn" type="button" onClick={()=>openPublication(platform.key,details.publications[platform.key]||'')}><ExternalLink size={15}/> {platform.label} öffnen</button>)}<button className="btn primary" disabled={detailsBusy} onClick={()=>void saveDetails()}><Save size={15}/> {detailsBusy?'Speichert…':'Metadaten speichern'}</button></div><p className="muted">Kleine Kürzel auf der Projektvorschau markieren gespeicherte Veröffentlichungslinks. Kein automatischer Online-Abgleich. Angaben werden in SQLite und project.json gespeichert.</p></>}
      </section>),
        variants: (<section className="panel variant-panel">
       <div className="panel-heading"><div><h2>Projektvarianten ({variantInfo.variants.length})</h2></div></div>
       <details className="project-form-disclosure" key={editVariant ?? "new-variant"} open={!!editVariant}>
         <summary className="project-section-toggle"><span className="project-disclosure-icon" aria-hidden="true">›</span>{editVariant?"Variante bearbeiten":"Neue Variante"}</summary>
         <form className="project-editor" onSubmit={event=>{event.preventDefault();if(!variantBusy&&variantName.trim())void saveVariant();}}>
           <label>Variantenname<input required maxLength={80} value={variantName} onChange={event=>setVariantName(event.target.value)} placeholder="z. B. Einfarbig"/></label>
           <label>Beschreibung (optional)<input maxLength={1000} value={variantDesc} onChange={event=>setVariantDesc(event.target.value)} placeholder="z. B. Für PLA"/></label>
           <div className="project-editor-actions">
             {editVariant&&<button className="btn" type="button" onClick={()=>{setEditVariant(null);setVariantName('');setVariantDesc('')}}>Abbrechen</button>}
             <button className="btn primary" type="submit" disabled={variantBusy||!variantName.trim()}>{editVariant?'Änderungen speichern':'Variante anlegen'}</button>
           </div>
         </form>
       </details>
{variantInfo.variants.length?<div className="variant-grid">{variantInfo.variants.map(v=><div className="variant-card" key={v.id}><div className="variant-card-head"><strong>{v.name}</strong><span className="muted">{variantInfo.links.filter(l=>l.variantId===v.id).length} Dateien</span></div><p>{v.description||'Keine zusätzliche Beschreibung'}</p><div className="buttons"><button className="btn tiny" disabled={variantBusy} onClick={()=>{setEditVariant(v.id);setVariantName(v.name);setVariantDesc(v.description)}}>Bearbeiten</button><button className="btn tiny" disabled={variantBusy} onClick={()=>void removeVariant(current.id,v.id,v.name)}>Löschen</button></div></div>)}</div>:<p className="muted">Noch keine Varianten vorhanden. Erstelle die erste Variante, um Dateien zuzuordnen.</p>}
       <p className="form-note">Dateizuordnung erfolgt direkt unten in der Dateiliste. Dateien ohne explizite Zuordnung gelten als gemeinsam und bleiben für alle Varianten verfügbar.</p>
      <ProjectPrintHistory key={current.id} id={current.id} variants={variantInfo.variants}/>
</section>),
        files: (<section className="panel">
          <div className="panel-heading"><h2>Projektdateien <span className="muted">({files.length})</span></h2>
            <button className="btn tiny" disabled={scanBusy} onClick={()=>void scanNow()}><RotateCw size={14}/> Aktualisieren</button>
          </div>
          <div className={'dropzone compact-dropzone '+(dragOver?'over':'')} aria-label="Dateien aus dem Explorer hier ablegen">
            <Upload size={18}/><strong>{dropBusy?'Dateien werden importiert …':'Dateien hier ablegen'}</strong>
          </div>
          {files.length ? <div className="project-file-browser">
            <nav className="project-file-list" aria-label="Dateien im Projekt">
              {files.map(file => {
                const revision = fileHistory[file.relativePath]?.[0]?.id ?? String(file.sizeBytes);
                return <ProjectFileTile key={current.id+':'+file.relativePath+':'+revision}
                  id={current.id} path={file.relativePath} extension={file.extension} revision={revision}
                  sizeLabel={bytes(file.sizeBytes)} selected={selectedFile===file.relativePath}
                  onSelect={()=>selectProjectFile(file.relativePath)}/>;
              })}
            </nav>
            <div className="project-file-content">
              {(() => {
                const file = files.find(item=>item.relativePath===selectedFile);
                if (!file) return <p className="muted">Wähle eine Datei aus der Liste.</p>;
                const path = file.relativePath;
                const ext = file.extension.toLowerCase();
                const previewable = ['3mf','stl','obj'].includes(ext);
                const revisions = fileHistory[path] ?? [];
                const revision = revisions[0]?.id ?? String(file.sizeBytes);
                return <section key={path} aria-label="Ausgewählte Datei">
                  <h3>{path}</h3>
                  <div className="buttons">
                    {['3mf','stl','obj','step','stp'].includes(ext)&&
                      <button className="btn primary" onClick={()=>void openInBambu(current.id,path)}>In Bambu Studio öffnen</button>}
                    <button className="btn" onClick={()=>void action('open_project_file',{id:current.id,relativePath:path})}><ExternalLink size={14}/> Öffnen</button>
                    {previewable&&previewClosed&&<button className="btn" onClick={()=>setPreviewClosed(false)}>3D-Vorschau anzeigen</button>}
                  </div>
                  {previewable&&!previewClosed&&<Suspense fallback={<p role="status">Lade 3D-Vorschau …</p>}>
                    <ModelPreview key={current.id+':'+path+':'+revision} projectId={current.id} relativePath={path}
                      onClose={()=>setPreviewClosed(true)} hidePath/>
                  </Suspense>}
                  {ext==='3mf'&&<SelectedFilePrintInfo id={current.id} path={path} revision={revision}/>}
                  {(previewable||variantInfo.variants.length>0)&&<details><summary>Dateioptionen</summary>
                    {previewable&&<button className="btn tiny" disabled={updatingCover||renderingPreviews||backupBusy}
                      onClick={()=>void useFileAsCover(current.id,path)}>Als Projektvorschau verwenden</button>}
                    {!!variantInfo.variants.length&&<div className="variant-file-assign"><span className="muted">Varianten:</span>
                      {variantInfo.variants.map(variant=><label className="variant-check" key={variant.id}>
                        <input type="checkbox" disabled={variantBusy}
                          checked={variantInfo.links.some(link=>link.relativePath===path&&link.variantId===variant.id)}
                          onChange={event=>void assignVariant(current.id,path,variant.id,event.target.checked)}/>{variant.name}
                      </label>)}
                      {!variantInfo.links.some(link=>link.relativePath===path)&&<span className="muted">Gemeinsam (alle)</span>}
                    </div>}
                  </details>}
                  <details><summary>Dateihistorie ({revisions.length})</summary>
                    {revisions.map(item=><div className="file-revision" key={item.id}>
                      <span>{date(item.capturedAt)} · {bytes(item.sizeBytes)} · {item.sha256.slice(0,10)}…</span>
                      <button className="btn tiny" onClick={()=>void restoreRevision(current.id,item.id)}><Copy size={13}/> Als Kopie herstellen</button>
                    </div>)}
                  </details>
                </section>;
              })()}
            </div>
          </div>:<p className="muted">Noch keine Dateien vorhanden.</p>}
        </section>),        info: (<section className="panel"><h2>Projektinformationen</h2>
          <div className="info"><span>Ordner</span><code>{current.slug}</code></div>
          <div className="info"><span>Erstellt</span><strong>{date(current.createdAt)}</strong></div>
          <div className="info"><span>Geändert</span><strong>{date(current.updatedAt)}</strong></div>
          <button className="btn" onClick={()=>void action('update_project',{id:current.id,input:{name:current.name,description:current.description,status:current.status,tags:current.tags},archived:!current.archived},current.archived?'Projekt wiederhergestellt.':'Projekt archiviert.')}><Archive size={15}/>{current.archived?'Wiederherstellen':'Projekt archivieren'}</button>
        </section>)       };
       if (!classicDetails) return <>
         <nav className="project-area-tabs" aria-label="Projektbereiche">
           {detailTabs.map(tab=><button type="button" key={tab} aria-pressed={detailTab===tab}
             onClick={()=>setDetailTab(tab)}>{tab}</button>)}
         </nav>
         {detailTab==='Dateien'&&blocks.files}
         {detailTab==='Varianten & Drucke'&&blocks.variants}
         {detailTab==='Versionen'&&<>{blocks.versions}{changes.length>0&&blocks.changes}</>}
         {detailTab==='Details'&&<>
           {blocks.completeness}{blocks.metadata}{blocks.info}
           <details className="panel">
             <summary>Projektvorschau einstellen</summary>
             <ProjectPreviewSettings key={current.id} id={current.id}
               fileRevision={JSON.stringify(files.map(file=>[file.relativePath,file.sizeBytes]))}
               busy={renderingPreviews||updatingCover||backupBusy} onUpdate={()=>refreshProjectCover(current.id)}/>
           </details>
         </>}
       </>;
       const visible=panels.filter(p=>p.visible);
       const stack=(items:PanelConfig[],side:string)=><div className="detail-stack"
         key={side}>{items.map(p=><React.Fragment key={p.id}>{blocks[p.id]}</React.Fragment>)}</div>;
       return <div className={"custom-detail-columns "+(layoutColumns===1?"single":"double")}>
         {layoutColumns===1?stack(visible,'one'):<>{stack(visible.filter(p=>p.column===1),'left')}{stack(visible.filter(p=>p.column===2),'right')}</>}
         <details className="panel"><summary>Projektvorschau einstellen</summary>
           <ProjectPreviewSettings key={current.id} id={current.id}
             fileRevision={JSON.stringify(files.map(file=>[file.relativePath,file.sizeBytes]))}
             busy={renderingPreviews||updatingCover||backupBusy} onUpdate={()=>refreshProjectCover(current.id)}/>
         </details>
       </div>;      })()}
    </> : page==='dashboard'?<><div className="top"><div><h1>Dashboard</h1><p>Deine 3D-Druckprojekte auf einen Blick.</p></div><button className="btn primary" onClick={()=>{setForm({...defaultInput});setFormTagsText('');setModal('new')}}><Plus size={16}/> Neues Projekt</button></div>
      <div className="stats">{([{key:'all',title:'Alle Projekte',value:counts.all},{key:'working',title:'In Arbeit',value:counts.working},{key:'finished',title:'Fertig',value:counts.finished},{key:'idea',title:'In Planung',value:counts.idea}]).map(s=><button key={s.key} onClick={()=>setDashboardFilter(dashboardFilter===s.key?'all':s.key)} className={'stat '+(dashboardFilter===s.key?'selected':'')}><span>{s.title}</span><strong>{s.value}</strong><small>{dashboardFilter===s.key?'✓ Filter aktiv':'Zum Filtern anklicken'}</small></button>)}</div>
      <section className="panel"><div className="panel-heading"><div><h2>{dashboardFilter==='all'?'Deine Projekte':statusNames[dashboardFilter as Status]}</h2><p>{dashboard.length} Projekte angezeigt</p></div><button className="btn" onClick={()=>{setPage('projects');setDashboardFilter('all')}}>Projektbibliothek →</button></div>{dashboard.length?<div className="project-grid">{dashboard.map(card)}</div>:<div className="empty">Hier sind noch keine Projekte. Erstelle dein erstes Projekt!</div>}</section>
    </>:page==='projects'?<><div className="top"><div><h1>Projektbibliothek</h1><p>Durchsuche und organisiere deine Projekte.</p></div><button className="btn primary" onClick={()=>{setForm({...defaultInput});setFormTagsText('');setModal('new')}}><Plus size={16}/> Neues Projekt</button></div>
      <div className="filters"><div className="search"><Search size={17}/><input placeholder="Projekte, Dateien und Tags suchen…" value={search} onChange={e=>setSearch(e.target.value)}/></div><select value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">Alle Status</option>{Object.entries(statusNames).map(([key,val])=><option value={key} key={key}>{val}</option>)}</select><select aria-label="Vollständigkeit filtern" value={completenessFilter} onChange={e=>setCompletenessFilter(e.target.value)}><option value="all">Alle Vollständigkeiten</option><option value="complete">Vollständig</option><option value="incomplete">Unvollständig</option></select><select aria-label="Kategorie filtern" value={categoryFilter} onChange={e=>setCategoryFilter(e.target.value)}><option value="all">Alle Kategorien</option>{[...new Set(Object.values(categories).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'de')).map(x=><option key={x} value={x}>{x}</option>)}</select><label className="check"><input type="checkbox" checked={includeArchived} onChange={e=>setIncludeArchived(e.target.checked)}/> Archivierte</label></div>
      <div className="filters">
        <select aria-label="Dateityp filtern" value={fileType} onChange={e=>setFileType(e.target.value as FileFilter)}>
          <option value="all">Alle Dateitypen</option>{fileTypes.map(type=><option key={type} value={type}>{type.toUpperCase()}</option>)}
          <option value="missing3mf">3MF fehlt</option>
        </select>
        <label className="check"><input type="checkbox" checked={recentOnly} onChange={e=>setRecentOnly(e.target.checked)}/> Letzte 7 Tage</label>
        <select aria-label="Filteransicht" value={activeFilter} onChange={e=>selectSavedFilter(e.target.value)}>
          <option value="">Filteransicht wählen</option>
          {builtInFilters.map((entry,i)=><option key={entry.name} value={'built:'+i}>{entry.name}</option>)}
          {savedFilters.map((entry,i)=><option key={entry.name} value={'saved:'+i}>{entry.name}</option>)}
        </select>
        <button className="btn" onClick={saveSearchFilter}>Filter speichern</button>
        {activeFilter.startsWith('saved:')&&<button className="btn" onClick={removeSearchFilter}>Gespeicherten Filter entfernen</button>}
        <button className="btn" disabled={indexBusy} onClick={()=>setIndexRevision(old=>old+1)}>Dateisuche aktualisieren</button>
      </div>
      {indexBusy&&<p role="status">Projektdateien werden erfasst …</p>}
      <div className="muted count">{visible.length} Projekte</div>
      {(query||!['all','missing3mf'].includes(fileType))&&visible.some(project=>matches.get(project.id)?.length)&&
        <section className="panel file-search-results"><h2>Dateitreffer</h2><ul>
          {visible.flatMap(project=>(matches.get(project.id)??[]).map(file=><li key={project.id+':'+file.relativePath}>
            <button className="btn tiny" onClick={()=>{setFileMatch({projectId:project.id,path:file.relativePath});setChosen(project.id);}}>
              {project.name} · {file.relativePath}
            </button></li>))}
        </ul></section>}{visible.length?<div className="project-grid">{visible.map(card)}</div>:<div className="empty">Keine passenden Projekte gefunden.</div>}
    </>:page==='import'?<><div className="top"><div><h1>Projekt importieren</h1><p>Vorhandene Projektordner sicher als Kopie übernehmen.</p></div><button className="btn primary" disabled={importBusy} onClick={()=>void pickImportFolder()}><FolderOpen size={16}/> Quellordner auswählen</button></div>
      <section className="panel"><h2>1. Quelle analysieren</h2><p>3db liest den ausgewählten Ordner rekursiv aus. Symbolische Links werden übersprungen.</p><div className="path">{importSource||'Noch kein Quellordner ausgewählt'}</div>{importBusy&&<p>Prüfung läuft…</p>}
      {importPreview&&<><div className="import-stats"><span><strong>{importPreview.entries.length}</strong> Dateien</span><span><strong>{bytes(importPreview.totalSizeBytes)}</strong> Gesamtgröße</span><span><strong>{importPreview.skippedLinks}</strong> übersprungene Verknüpfungen</span></div>
      <h2>2. Zielordner prüfen</h2><p>Automatische Zuordnung nach Dateiendung. Unbekannte Dateien landen unter Other. Bei identischen Zielnamen bitte Kategorie oder Dateinamen anpassen.</p>
      <div className="import-scroll"><table className="import-table"><thead><tr><th>Quelldatei</th><th>Zielordner</th><th>Zieldateiname</th><th>Größe</th></tr></thead><tbody>{importPreview.entries.map(entry=>{
       const mapped=importMappings.find(m=>m.sourceRelativePath===entry.sourceRelativePath);
       const filename=entry.targetRelativePath.split('/').pop()||'';
       return <tr key={entry.sourceRelativePath}><td title={entry.sourceRelativePath}>{entry.sourceRelativePath}</td><td><select disabled={importBusy} value={entry.category} onChange={e=>void updateImportMapping(entry.sourceRelativePath,e.target.value,mapped?.targetName??null)}>{['Models','Printfiles','Images','Documents','Other'].map(x=><option key={x}>{x}</option>)}</select></td>
       <td><input aria-label={'Zieldateiname '+entry.sourceRelativePath} disabled={importBusy} defaultValue={mapped?.targetName??filename} key={entry.sourceRelativePath+'-'+(mapped?.targetName??filename)} onBlur={e=>{if(e.target.value!==filename)void updateImportMapping(entry.sourceRelativePath,entry.category,e.target.value)}}/></td><td>{bytes(entry.sizeBytes)}</td></tr>
      })}</tbody></table></div>
      {importPreview.conflicts.length>0&&<div className="alert error" style={{marginTop:12}}><div><strong>Namenskonflikte müssen vor dem Import gelöst werden:</strong>{importPreview.conflicts.map(c=><div key={c}>{c}</div>)}</div></div>}
      <h2 style={{marginTop:18}}>3. Neues Projekt erstellen</h2><div className="import-inputs"><label>Projektname *<input maxLength={120} value={importData.name} onChange={e=>setImportData({...importData,name:e.target.value})}/></label><label>Beschreibung<input maxLength={5000} value={importData.description} onChange={e=>setImportData({...importData,description:e.target.value})}/></label><label>Status<select value={importData.status} onChange={e=>setImportData({...importData,status:e.target.value as Status})}>{Object.entries(statusNames).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label><label>Tags (Komma getrennt)<input value={importTagsText} onChange={e=>setImportTagsText(e.target.value)} placeholder="Büro, Funktionsteil, Laptop"/></label></div>
      <p className="form-note">Vorschau: Projects / [Projektname] / Models · Printfiles · Images · Documents · Other (bei Bedarf) · project.json. Die Kopie wird vor Übernahme geprüft; Originaldateien bleiben erhalten.</p>
      <div className="buttons end"><button className="btn primary" disabled={importBusy||importPreview.conflicts.length>0||!importData.name.trim()} onClick={()=>void commitImport()}><FolderInput size={16}/> Projekt als Kopie importieren</button></div></>}
      </section>
    </>:<><div className="top"><div><h1>Einstellungen</h1><p>Persönliche Darstellung und Projektablage.</p></div></div>
      <nav className="settings-tabs" aria-label="Einstellungsbereiche">
        {settingsTabs.map(tab => <button key={tab} type="button" className="btn" aria-pressed={settingsTab===tab} onClick={()=>setSettingsTab(tab)}>{tab}</button>)}
      </nav>
{settingsTab==='Darstellung'&&<><section className="panel settings"><h2>Darstellung</h2><label className="setting"><span><strong>Projektvorschaubilder anzeigen</strong><small>Ohne Bilder erscheinen kompaktere Karten.</small></span><input type="checkbox" checked={showPreviews} onChange={e=>setShowPreviews(e.target.checked)}/></label><label className="setting"><span><strong>Farbschema</strong><small>Systemmodus folgt der Windows-Einstellung.</small></span><select value={theme} onChange={e=>setTheme(e.target.value as typeof theme)}><option value="system">System</option><option value="dark">Dunkel</option><option value="light">Hell</option></select></label></section><section className="panel settings"><label className="setting"><span><strong>Kachellayout für Projektdetails</strong><small>Aktiviere dein bisheriges Layout als Alternative zur Detailansicht mit Reitern.</small></span><input type="checkbox" checked={classicDetails} onChange={event=>setClassicDetails(event.target.checked)}/></label></section>
      {classicDetails&&<section className="panel settings layout-settings"><h2>Projektübersicht gestalten</h2><p>Ziehe die Kacheln am Griff an ihre Wunschposition. In der zweispaltigen Ansicht kannst du sie direkt zwischen beiden Spalten verschieben. Keine Leerzeilen zwischen unterschiedlich hohen Kacheln.</p>
       <div className="setting"><strong>Ansicht</strong><select aria-label="Spaltenanzahl" value={layoutColumns} onChange={e=>setLayoutColumns(Number(e.target.value) as 1|2)}><option value={1}>Eine Spalte</option><option value={2}>Zwei Spalten</option></select></div>
       <div className={"layout-board "+(layoutColumns===1?"single":"double")}>
        {([1,2] as const).filter(c=>layoutColumns===2||c===1).map(column=><div className={'layout-drop-column '+(dragTarget==='column'+column?'drop-active':'')} key={column} data-layout-column={column}>
         <div className="layout-column-title">{layoutColumns===1?'Projektübersicht':column===1?'Linke Spalte':'Rechte Spalte'}</div>
         {panels.filter(p=>layoutColumns===1||p.column===column).map((p,i,list)=>{
          return <div key={p.id} data-layout-item={p.id} className={'layout-editor-item '+(dragPanel===p.id?'drag-source ':'')+(dragTarget===p.id?'drop-active':'')}>
           <button type="button" title="Mit gedrückter Maustaste verschieben" aria-label={`${panelNames[p.id]} verschieben`} className="draghandle" onPointerDown={e=>beginLayoutDrag(e,p.id)} onPointerMove={updateLayoutDrag} onPointerUp={finishLayoutDrag} onPointerCancel={cancelLayoutDrag}>⠿</button>
           <strong>{panelNames[p.id]}</strong>
           <label><input type="checkbox" checked={p.visible} onChange={e=>editPanel(p.id,{visible:e.target.checked})}/> Anzeigen</label>
           <button className="btn tiny" title="Eine Position nach oben" disabled={i===0} onClick={()=>movePanel(p.id,-1)}>↑</button>
           <button className="btn tiny" title="Eine Position nach unten" disabled={i===list.length-1} onClick={()=>movePanel(p.id,1)}>↓</button>
           {layoutColumns===2&&<button className="btn tiny" title="In andere Spalte verschieben" onClick={()=>placePanel(p.id,column===1?2:1)}>{column===1?'→':'←'}</button>}
          </div>})}
         <div className="layout-drop-hint">Kachel hier ablegen</div>
        </div>)}
       </div>
       <button className="btn" style={{marginTop:12}} onClick={()=>{setPanels(defaultPanels);setLayoutColumns(2)}}>Standardlayout wiederherstellen</button>
      </section>}
      </>}
{settingsTab==='Vorschaubilder'&&<><section className="panel settings"><h2>Vorschaubilder</h2>
      <p>Erzeugt Standbilder für die Projektkacheln und speichert sie als PNG in der Projektbibliothek. Nach Modelländerungen kannst du die Bilder erneut vorrendern.</p>
      <button className="btn" disabled={renderingPreviews||backupBusy||!projects.length} onClick={()=>void generatePreviews()}>Vorschauen vorrendern</button>
      {previewProgress&&<p role="status">{renderingPreviews?"":"Letzter Durchlauf: "}{previewProgress}</p>}</section>
</>}
{settingsTab==='Projektbibliothek'&&<>
<LibraryBackupSettings busy={backupBusy||movingLibrary||renderingPreviews} onBusy={setBackupBusy}/>
<section className="panel settings"><h2>Bambu Studio</h2>
  {bambuPath&&<p className="path">{bambuPath}</p>}
  <button className="btn" onClick={()=>void chooseBambu().catch(error=>setError(String(error)))}>Bambu Studio auswählen</button>
</section><section className="panel settings"><h2>Projektablage</h2><p>3db verwendet einen verwalteten Hauptordner.</p><div className="path">{libraryPath||'Wird beim Start ermittelt'}</div><button className="btn" onClick={()=>void chooseLibrary()}>Bibliothek wechseln</button>
      <button className="btn" disabled={renderingPreviews||movingLibrary||backupBusy} onClick={()=>void chooseLibrary(true)}>Bestehende Bibliothek umziehen</button>
      <p className="muted">Der Umzug übernimmt Projekte, Datenbank, Versionen und Vorschaubilder in einen leeren Ordner. Der bisherige Ordner bleibt als Rückfallkopie erhalten.</p>
      <p className="muted">Wähle einen leeren Ordner für eine neue Bibliothek oder den Ordner einer bestehenden 3db-Bibliothek. Bestehende Dateien werden dabei nicht verschoben. Der Wechsel gilt ab dem nächsten Programmstart.</p>
      {nextLibrary&&<p role="status">Beim nächsten Start: {nextLibrary}</p>}</section>
      <section className="panel settings"><h2>Pflichtdateien für alle Projekte</h2><p>Diese Regeln gelten global für die Vollständigkeitsprüfung. Bestehende Projekte übernehmen Änderungen sofort; individuelle Aufgaben bleiben erhalten.</p>{globalRequirements.map(r=><label className="setting" key={r.kind}><span><strong>{({stl:'STL-Datei', '3mf':'3MF-Datei',image:'Projektbild',pdf:'PDF-Dokumentation'} as Record<string,string>)[r.kind]||r.kind}</strong><small>{r.required?'Wird für 100 % Vollständigkeit benötigt':'Optional, beeinflusst die Prozentzahl nicht'}</small></span><input type="checkbox" disabled={requirementsBusy} checked={r.required} onChange={e=>void changeRequirement(r.kind,e.target.checked)}/></label>)}</section>
      </>}
{settingsTab==='Diagnose'&&<><section className="panel settings"><h2>Audit-Protokoll</h2><p>Lokale Diagnose für 3db. Erfasst Zeitstempel, Funktionsnamen und Erfolg oder Fehler – keine Dateinamen, Projektnamen oder Inhalte. Prüfe die Datei vor dem Weitergeben.</p><button className="btn" onClick={()=>void invoke('open_diagnostic_folder').catch(e=>setError(String(e)))}>📁 Log-Ordner im Explorer öffnen</button><p className="muted">Pfad: %LOCALAPPDATA%\3db\logs\3db-audit.log. Bei Bedarf ältere Datei 3db-audit.log.old beilegen.</p></section></>}
    </>}
   </main>
   {(movingLibrary||movedLibrary)&&<div className="backdrop"><div className="dialog" role="dialog" aria-modal="true" aria-label="Bibliotheksumzug">
     <h2>{movingLibrary?'Bibliothek wird übernommen':'Bibliothek übertragen'}</h2>
     {movingLibrary?<p role="status">3db kopiert und prüft die Projektdateien. Lass das Fenster bis zum Abschluss geöffnet.</p>:<>
       <p>Nach dem Neustart arbeitet 3db mit der Bibliothek unter {movedLibrary}.</p>
       <button className="btn primary" autoFocus onClick={()=>void invoke('restart_after_library_transfer').catch(e=>setError(String(e)))}>3db neu starten</button>
     </>}
   </div></div>}
   {modal&&<div className="backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)setModal(null)}}><div className="dialog" role="dialog" aria-modal="true" aria-labelledby="form-title"><div className="dialog-heading"><h2 id="form-title">{modal==='new'?'Neues Projekt':'Projekt bearbeiten'}</h2><button className="icon" onClick={()=>setModal(null)}><X size={18}/></button></div><form onSubmit={submit}><label>Projektname *<input autoFocus value={form.name} maxLength={120} onChange={e=>setForm({...form,name:e.target.value})} placeholder="z. B. Laptopständer" required/></label><label>Beschreibung<textarea value={form.description} maxLength={5000} onChange={e=>setForm({...form,description:e.target.value})} rows={3} placeholder="Was möchtest du drucken?"/></label><label>Status<select value={form.status} onChange={e=>setForm({...form,status:e.target.value as Status})}>{Object.entries(statusNames).map(([s,l])=><option key={s} value={s}>{l}</option>)}</select></label><label>Tags <span className="muted">(mit Komma trennen)</span><div className="tagsinput"><Tag size={16}/><input value={formTagsText} onChange={e=>setFormTagsText(e.target.value)} placeholder="Büro, BMW, Zubehör"/></div></label>{modal==='new'&&<p className="form-note">Es entstehen die Ordner Models, Printfiles, Images und Documents sowie eine project.json.</p>}<div className="buttons end"><button type="button" className="btn" onClick={()=>setModal(null)}>Abbrechen</button><button type="submit" className="btn primary" disabled={busy||!form.name.trim()}>{busy?'Speichern…':modal==='new'?'Projekt erstellen':'Speichern'}</button></div></form></div></div>}
 </div>;
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><App/></React.StrictMode>);
