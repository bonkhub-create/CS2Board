"use strict";
// Team documents share the existing records API and optimistic version checks.
const noteTypes={paragraph:"Text",h1:"Heading 1",h2:"Heading 2",h3:"Heading 3",bullet:"Bulleted list",number:"Numbered list",check:"To-do list",quote:"Quote",callout:"Callout",code:"Code",divider:"Divider",h4:"Heading 4",toggle:"Toggle list",toggleh1:"Toggle heading 1",toggleh2:"Toggle heading 2",toggleh3:"Toggle heading 3",toggleh4:"Toggle heading 4",pageLink:"Link to page",table:"Table",image:"Image",video:"Video",audio:"Audio",fileLink:"File link",bookmark:"Web bookmark",embed:"Embed link",database:"Database",chart:"Chart",toc:"Table of contents",equation:"Block equation",button:"Link button",breadcrumb:"Breadcrumb",tabs:"Tabs",columns:"Columns",mermaid:"Mermaid source",synced:"Linked page excerpt",linkedDatabase:"Linked database",form:"Entry form"};
let noteUndo=[],noteRedo=[],noteHistoryId=null,noteHistoryPresent="",noteHistoryGroup="",noteHistoryTime=0,noteRestoring=false,noteSelectedBlock=null,noteUploads=0;
let noteId=null,noteVersion=0,noteDraft=null,noteDirty=false,noteSaving=false,noteTimer=null,noteSearch="",noteConflict=false,noteSelection=null,noteEpoch=0;
const noteWritable=()=>state.member&&state.member.role!=="substitute";
const noteRecords=()=>state.records.filter(r=>r.kind==="teamnote").sort((a,b)=>(a.note_position??Number.MAX_SAFE_INTEGER)-(b.note_position??Number.MAX_SAFE_INTEGER)||(a.created||0)-(b.created||0)||a.id.localeCompare(b.id));
function makeNoteBlock(type="paragraph"){return {id:crypto.randomUUID(),type,html:"",done:false}}
function cleanNoteHtml(html){
 const template=document.createElement("template");template.innerHTML=String(html||"");
 const out=document.createElement("div"),allowed=new Set(["B","STRONG","I","EM","U","S","STRIKE","CODE","BR","A","DIV","P","UL","OL","LI"]);
 function walk(n,parent){
  if(n.nodeType===Node.TEXT_NODE){parent.append(document.createTextNode(n.textContent));return}
  if(n.nodeType!==Node.ELEMENT_NODE||["SCRIPT","STYLE","IFRAME","OBJECT","EMBED","SVG","MATH"].includes(n.tagName))return;
  if(!allowed.has(n.tagName)){for(const c of n.childNodes)walk(c,parent);return;}
  let tag=n.tagName.toLowerCase();if(tag==="strike")tag="s";
  const el=document.createElement(tag);
  if(tag==="a"){try{const url=new URL(n.getAttribute("href"));if(!["https:","http:"].includes(url.protocol))throw Error();el.href=url.href;el.target="_blank";el.rel="noopener noreferrer";}catch{for(const c of n.childNodes)walk(c,parent);return;}}
  for(const c of n.childNodes)walk(c,el);parent.append(el);
 }
 for(const c of template.content.childNodes)walk(c,out);return out.innerHTML;
}
function notePlain(html){const t=document.createElement("template");t.innerHTML=cleanNoteHtml(html);return t.content.textContent||""}
function selectNote(id){
 if(id===noteId&&noteDraft)return;
 if(noteUploads){toast("Wait for the screenshot upload to finish.",true);return}
 if(noteDirty||noteSaving){if(!leaveTeamNotes())return;}
 const row=noteRecords().find(r=>r.id===id);if(!row)return;
 noteId=row.id;noteVersion=row.version;noteDraft={title:row.data.title,blocks:Array.isArray(row.data.blocks)?row.data.blocks.map(b=>normalizeNote(b)):[]};
 noteDirty=false;noteConflict=false;noteSelection=null;resetNoteHistory();renderTeamNotes();
}
function leaveTeamNotes(){
 if(noteUploads){toast("Wait for the screenshot upload to finish.",true);return false}
 if(noteSaving){toast("Wait for the current save to finish.",true);return false;}
 if(noteDirty&&!confirm("You have unsaved team page changes. Discard them?"))return false;
 dismissNoteMenu();clearTimeout(noteTimer);noteId=null;noteDraft=null;noteDirty=false;noteConflict=false;noteSelection=null;resetNoteHistory();return true;
}
function noteStatus(msg){const el=document.getElementById("noteStatus");if(el)el.textContent=msg;}
function resetNoteHistory(){noteUndo=[];noteRedo=[];noteHistoryId=noteId;noteHistoryPresent=noteDraft?JSON.stringify(noteDraft):"";noteHistoryGroup="";noteHistoryTime=0;noteSelectedBlock=null;noteRevealBlock=null;noteRevealSection=null;updateNoteHistoryButtons()}
function updateNoteHistoryButtons(){const undo=document.getElementById("noteUndo"),redo=document.getElementById("noteRedo");if(undo)undo.disabled=!!noteUploads||!noteUndo.length;if(redo)redo.disabled=!!noteUploads||!noteRedo.length}
function trimNoteHistory(stack){let bytes=0;for(let i=stack.length-1;i>=0;i--){bytes+=stack[i].length*2;if(bytes>10000000||stack.length-i>80){stack.splice(0,i+1);break}}}
function recordNoteHistory(group=""){
 const next=JSON.stringify(noteDraft);if(noteHistoryId!==noteId){resetNoteHistory();return}
 if(next===noteHistoryPresent)return;
 const now=Date.now(),merge=group&&group===noteHistoryGroup&&now-noteHistoryTime<900&&noteUndo.length;
 if(!merge)noteUndo.push(noteHistoryPresent);
 noteHistoryPresent=next;noteHistoryGroup=group;noteHistoryTime=now;noteRedo=[];trimNoteHistory(noteUndo);updateNoteHistoryButtons();
}
function noteHistoryStep(redo=false){
 if(!noteWritable()||!noteDraft||noteUploads)return;const from=redo?noteRedo:noteUndo,to=redo?noteUndo:noteRedo;if(!from.length)return;
 const active=noteSelectedBlock,index=Math.max(0,noteDraft.blocks.findIndex(b=>b.id===active)),titleFocused=document.activeElement?.id==="noteTitle";
 to.push(noteHistoryPresent);trimNoteHistory(to);noteDraft=JSON.parse(from.pop());if(!noteDraft.blocks.length)noteDraft.blocks.push(makeNoteBlock());noteHistoryPresent=JSON.stringify(noteDraft);noteHistoryGroup="";noteHistoryTime=0;
 noteRestoring=true;markNoteDirty();noteRestoring=false;
 const title=document.getElementById("noteTitle");if(title)title.value=noteDraft.title;const crumb=document.querySelector(".note-crumb");if(crumb)crumb.textContent="Info Sheet / "+noteDraft.title;renderNoteBlocks();updateNoteHistoryButtons();if(titleFocused)title?.focus();else if(active&&noteBlock(active))noteFocus(active);else if(noteDraft.blocks.length)noteFocus(noteDraft.blocks[Math.min(index,noteDraft.blocks.length-1)].id);
}
function markNoteDirty(group=""){if(!noteWritable()||!noteDraft)return;if(!noteRestoring)recordNoteHistory(typeof group==="string"?group:"");noteDirty=true;noteEpoch++;noteStatus(noteConflict?"Conflict — copy or reload before editing again":"Unsaved changes");clearTimeout(noteTimer);if(!noteConflict)noteTimer=setTimeout(()=>saveTeamNote(),850);if(noteSearch.trim())updateNoteList()}
async function saveTeamNote(){
 if(!noteWritable()||!noteDraft||!noteId||!noteDirty||noteSaving||noteConflict)return;
 clearTimeout(noteTimer);const id=noteId,version=noteVersion,epoch=noteEpoch;
 const payload={title:noteDraft.title.trim(),blocks:noteDraft.blocks.map(b=>normalizeNote(b))};
 if(!payload.title){noteStatus("Enter a page title");return;}
 noteSaving=true;noteStatus("Saving…");
 try{
  const result=await request({action:"update",id,version,kind:"teamnote",data:payload});
  const row=state.records.find(r=>r.id===id);if(row){row.data=payload;row.version=result.version;row.updated=Date.now();row.updated_by=state.member.id;}
  noteVersion=result.version;noteDirty=noteEpoch!==epoch;
  noteStatus(noteDirty?"Unsaved changes":"Saved");updateNoteList();
 }catch(e){noteConflict=/updated|reload|overwrit/i.test(e.message);noteStatus(noteConflict?"Conflict: page changed elsewhere. Copy your draft, then reload.":"Save failed — "+e.message);toast(e.message,true)}
 finally{noteSaving=false;if(noteDirty&&!noteConflict&&document.getElementById("noteStatus")?.textContent==="Unsaved changes")noteTimer=setTimeout(saveTeamNote,400)}
}
async function createTeamNote(copy=false){
 if(!noteWritable()||noteSaving)return;
 const data=copy&&noteDraft?{title:(noteDraft.title+" (copy)").slice(0,180),blocks:noteDraft.blocks.map(b=>({...structuredClone(b),id:crypto.randomUUID()}))}:{title:"Untitled page",blocks:[makeNoteBlock()]};
 if(!leaveTeamNotes())return;
 try{const result=await request({action:"create",kind:"teamnote",data});await refresh(false);selectNote(result.id);document.getElementById("noteTitle")?.focus();document.getElementById("noteTitle")?.select();toast("Page created");}catch(e){toast(e.message,true)}
}
let noteOrderSaving=false,noteDragId=null;
const canOrderNotes=()=>state.member?.role==="owner"&&!noteSearch.trim()&&!noteOrderSaving;
function clearNoteDropMarks(){document.querySelectorAll(".note-page-row").forEach(row=>row.classList.remove("drop-before","drop-after","dragging"))}
let noteRevealBlock=null,noteRevealSection=null;
const noteSearchNormalize=v=>String(v??"").normalize("NFKD").replace(/\p{M}/gu,"").toLowerCase().replace(/\s+/g," ").trim();
function noteSearchHtml(html){
 if(!html)return "";
 const t=document.createElement("template");t.innerHTML=cleanNoteHtml(html);
 t.content.querySelectorAll("br").forEach(e=>e.replaceWith(" "));
 t.content.querySelectorAll("div,p,li,ul,ol").forEach(e=>e.append(" "));
 return (t.content.textContent||"").replace(/\s+/g," ").trim();
}
function noteBlockSearchParts(b){
 const parts=[noteSearchHtml(b.html),noteSearchHtml(b.extra),b.url||""];
 if(Array.isArray(b.cells))for(const row of b.cells)parts.push(...row.map(String));
 if(Array.isArray(b.entries))for(const entry of b.entries)for(const key of ["name","status","date","value","notes","location"])parts.push(String(entry[key]??""));
 if(Array.isArray(b.sections))for(const section of b.sections)parts.push(String(section.title||""),noteSearchHtml(section.html));
 if(b.targetPage){const target=noteRecords().find(r=>r.id===b.targetPage);if(target)parts.push(target.data.title)}
 return parts.filter(Boolean);
}
function noteSearchMatch(r,terms){
 const data=r.id===noteId&&noteDraft?noteDraft:r.data,title=String(data.title||""),blocks=(data.blocks||[]).map(b=>({b,parts:noteBlockSearchParts(b)}));
 const titleText=noteSearchNormalize(title),allText=noteSearchNormalize([title,...blocks.flatMap(x=>x.parts)].join(" "));
 if(!terms.every(term=>allText.includes(term)))return null;
 const score=str=>terms.filter(term=>noteSearchNormalize(str).includes(term)).length;
 const titleScore=score(title),best=blocks.map(x=>({...x,score:score(x.parts.join(" "))})).sort((a,b)=>b.score-a.score)[0];
 const match=best?.score?best:null,part=match?.parts.slice().sort((a,b)=>score(b)-score(a))[0]||"";
 const start=part?Math.max(0,part.toLowerCase().indexOf(terms[0])-32):0;
 const snippet=part?(start?"…":"")+part.slice(start,start+105)+(start+105<part.length?"…":""):"";
 let section=null;if(match&&Array.isArray(match.b.sections)){const si=match.b.sections.findIndex(x=>terms.some(t=>noteSearchNormalize(x.title+" "+noteSearchHtml(x.html)).includes(t)));if(si>=0)section=si;}
 return {title,blockId:match?.b.id||null,snippet,section,rank:titleScore*100+(match?.score||0)};
}
async function openNoteSearchResult(id,match){
 if(id!==noteId){
  if(noteUploads||noteSaving){toast("Wait for the current save or upload to finish.",true);return}
  if(noteDirty){await saveTeamNote();if(noteDirty||noteSaving){toast("Save your current document before opening another search result.",true);return}}
  selectNote(id);
 }
 if(noteId!==id)return;
 if(match?.blockId){noteRevealBlock=match.blockId;noteRevealSection=match.section;renderNoteBlocks();const row=document.querySelector('[data-note-block-id="'+CSS.escape(match.blockId)+'"]');if(row){row.classList.add("note-search-highlight");row.scrollIntoView({behavior:"smooth",block:"center"});setTimeout(()=>row.classList.remove("note-search-highlight"),3500)}}
 else document.getElementById("noteTitle")?.scrollIntoView({behavior:"smooth",block:"center"});
}
function updateNoteList(){
 const list=document.getElementById("notePageList");if(!list||noteDragId)return;
 const q=noteSearchNormalize(noteSearch),terms=q.split(" ").filter(Boolean),all=noteRecords(),matches=new Map();
 if(q)for(const r of all){const match=noteSearchMatch(r,terms);if(match)matches.set(r.id,match)}
 const rows=q?all.filter(r=>matches.has(r.id)).sort((a,b)=>matches.get(b.id).rank-matches.get(a.id).rank):all,order=canOrderNotes()&&rows.length>1;
 const status=document.getElementById("noteSearchStatus");if(status){status.hidden=!q;status.textContent=q?rows.length+" matching document"+(rows.length===1?"":"s"):"";}
 const clear=document.getElementById("noteSearchClear");if(clear)clear.hidden=!noteSearch;
 list.innerHTML=rows.length?rows.map((r,i)=>'<div class="note-page-row" '+(order?'draggable="true" data-order-id="'+esc(r.id)+'"':'')+'><button class="note-page '+(r.id===noteId?"selected":"")+'" data-note-id="'+esc(r.id)+'" '+(order?'title="Drag to reorder, or use Alt + Up / Down"':'')+'><span>▧</span><span class="note-page-name">'+esc(matches.get(r.id)?.title??(r.id===noteId&&noteDraft?noteDraft.title:r.data.title))+(q&&matches.get(r.id)?.snippet?'<small class="note-search-snippet">'+esc(matches.get(r.id).snippet)+'</small>':'')+'</span>'+(order?'<span class="note-page-grip" aria-hidden="true">⠿</span>':'')+'</button>'+(order?'<div class="note-order-arrows"><button type="button" data-note-step="-1" aria-label="Move '+esc(r.data.title)+' up" '+(i===0?"disabled":"")+' title="Move up">↑</button><button type="button" data-note-step="1" aria-label="Move '+esc(r.data.title)+' down" '+(i===rows.length-1?"disabled":"")+' title="Move down">↓</button></div>':'')+'</div>').join(""):'<p class="muted note-search-empty">'+(q?'No matching documents. Try another search.':'No pages found.')+'</p>';
 list.querySelectorAll("[data-note-id]").forEach(b=>{b.onclick=()=>{if(!noteDragId){if(q)openNoteSearchResult(b.dataset.noteId,matches.get(b.dataset.noteId));else selectNote(b.dataset.noteId)}};b.onkeydown=e=>{if(order&&e.altKey&&(e.key==="ArrowUp"||e.key==="ArrowDown")){e.preventDefault();moveNoteBy(b.dataset.noteId,e.key==="ArrowUp"?-1:1,true)}}});
 list.querySelectorAll("[data-order-id]").forEach(row=>{
  const id=row.dataset.orderId;
  row.querySelectorAll("[data-note-step]").forEach(btn=>btn.onclick=()=>moveNoteBy(id,Number(btn.dataset.noteStep),true));
  row.ondragstart=e=>{if(!canOrderNotes()){e.preventDefault();return}noteDragId=id;e.dataTransfer.effectAllowed="move";e.dataTransfer.setData("text/plain",id);row.classList.add("dragging")};
  row.ondragover=e=>{if(!noteDragId||noteDragId===id)return;e.preventDefault();e.dataTransfer.dropEffect="move";clearNoteDropMarks();const rect=row.getBoundingClientRect();row.classList.add(e.clientY<rect.top+rect.height/2?"drop-before":"drop-after")};
  row.ondragleave=e=>{if(!row.contains(e.relatedTarget))row.classList.remove("drop-before","drop-after")};
  row.ondrop=e=>{if(!noteDragId)return;e.preventDefault();const from=noteDragId;noteDragId=null;clearNoteDropMarks();if(from===id){updateNoteList();return}const ids=noteRecords().map(r=>r.id).filter(x=>x!==from);const rect=row.getBoundingClientRect();ids.splice(ids.indexOf(id)+(e.clientY>=rect.top+rect.height/2?1:0),0,from);persistNoteOrder(ids)};
  row.ondragend=()=>{noteDragId=null;clearNoteDropMarks();updateNoteList()};
 });
}
function moveNoteBy(id,step,focus=false){if(!canOrderNotes())return;const ids=noteRecords().map(r=>r.id),i=ids.indexOf(id),j=i+step;if(i<0||j<0||j>=ids.length)return;[ids[i],ids[j]]=[ids[j],ids[i]];persistNoteOrder(ids,focus?id:null)}
async function persistNoteOrder(ids,focusId=null){
 if(!canOrderNotes())return;
 const previous=new Map(noteRecords().map(r=>[r.id,r.note_position]));if(ids.every((id,i)=>noteRecords()[i]?.id===id))return;
 noteOrderSaving=true;ids.forEach((id,i)=>{const r=state.records.find(x=>x.id===id);if(r)r.note_position=i});updateNoteList();
 try{await request({action:"noteOrder",ids});toast("Document order saved");}
 catch(e){state.records.forEach(r=>{if(previous.has(r.id))r.note_position=previous.get(r.id)});toast(e.message,true)}
 finally{noteOrderSaving=false;updateNoteList();if(focusId)document.querySelector('[data-note-id="'+CSS.escape(focusId)+'"]')?.focus()}
}
function formatNote(command){
 if(!noteSelection?.edit.isConnected||!noteWritable())return;
 let value=null;if(command==="createLink"){value=prompt("Link URL (https://…)");if(!value)return;try{if(!["https:","http:"].includes(new URL(value).protocol))throw Error()}catch{toast("Use a valid HTTP or HTTPS URL",true);return;}}
 const edit=noteSelection.edit;edit.focus();const sel=getSelection();sel.removeAllRanges();sel.addRange(noteSelection.range);document.execCommand(command,false,value);edit.dispatchEvent(new Event("input",{bubbles:true}));
}
window.addEventListener("beforeunload",e=>{if(noteDirty||noteSaving||noteUploads){e.preventDefault();e.returnValue="";}});

// Continuous page canvas; the page model is independent of the editing DOM.
const noteColors={default:"",gray:"#a7a2a4",brown:"#c4a082",orange:"#ef9b60",yellow:"#e9c65c",green:"#84bf9e",blue:"#7daee6",purple:"#b9a0e8",pink:"#e6a1c4",red:"#e88c91"};
const noteBackgrounds={default:"",gray:"#373438",brown:"#49342b",orange:"#513522",yellow:"#4b4225",green:"#263e34",blue:"#29394d",purple:"#3e3151",pink:"#4d3040",red:"#502c35"};
const noteViews=["table","board","gallery","list","feed","dashboard","calendar","timeline"];
const noteCharts=["vertical bar","horizontal bar","line","donut","number"];
let noteMenu=null,noteMenuFocus=0;
function normalizeNote(b){return {...b,type:noteTypes[b.type]?b.type:"paragraph",html:cleanNoteHtml(b.html),extra:cleanNoteHtml(b.extra),done:!!b.done,sections:Array.isArray(b.sections)?b.sections.map(x=>({title:String(x.title||""),html:cleanNoteHtml(x.html)})):undefined}}
function noteUrl(v){try{const u=new URL(v);return ["https:","http:"].includes(u.protocol)?u.href:""}catch{return ""}}
function noteBlock(id){return noteDraft?.blocks.find(b=>b.id===id)}
function noteEditor(id){return document.querySelector('[data-note-content="'+CSS.escape(id)+'"]')}
function noteFocus(id,atStart=false){selectNoteBlock(id);const e=noteEditor(id);if(!e){document.querySelector('[data-note-block-id="'+CSS.escape(id)+'"]')?.focus();return}e.focus();const r=document.createRange();r.selectNodeContents(e);r.collapse(atStart);const s=getSelection();s.removeAllRanges();s.addRange(r)}
function renderTeamNotes(){
 dismissNoteMenu();
 if(!noteDraft&&noteRecords().length){const r=noteRecords()[0];noteId=r.id;noteVersion=r.version;noteDraft={title:r.data.title,blocks:(r.data.blocks||[]).map(normalizeNote)}}
 const write=noteWritable(),selected=noteRecords().find(r=>r.id===noteId),sidebar=document.getElementById("noteSidebar");
 sidebar.innerHTML='<div class="note-side-head"><span>DOCUMENTS</span>'+(write?'<button id="noteNew" title="New document" aria-label="New document">＋</button>':'')+'</div><div class="note-search-wrap"><input id="noteSearch" type="search" aria-label="Search documents and contents" placeholder="Search pages…" value="'+esc(noteSearch)+'"><button id="noteSearchClear" type="button" aria-label="Clear page search" title="Clear search" hidden>×</button></div><div id="noteSearchStatus" class="note-search-status" role="status" aria-live="polite" hidden></div><div id="notePageList"></div>';
 const search=sidebar.querySelector("#noteSearch"),clearSearch=()=>{search.value="";noteSearch="";noteRevealBlock=null;noteRevealSection=null;updateNoteList();search.focus()};
 updateNoteList();search.oninput=e=>{noteSearch=e.target.value;noteDragId=null;clearNoteDropMarks();updateNoteList()};search.onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();if(noteSearch.trim())sidebar.querySelector("[data-note-id]")?.click()}else if(e.key==="Escape"){e.preventDefault();clearSearch()}};sidebar.querySelector("#noteSearchClear").onclick=clearSearch;sidebar.querySelector("#noteNew")?.addEventListener("click",()=>createTeamNote());
 const content=document.getElementById("content");
 if(!noteDraft){content.innerHTML='<div class="note-canvas note-empty"><h1>Info Sheet</h1><p class="muted">Your team’s shared documents.</p>'+(write?'<button id="noteFirst" class="button primary">Create document</button>':'')+'</div>';document.getElementById("noteFirst")?.addEventListener("click",()=>createTeamNote());return}
 if(!noteDraft.blocks.length)noteDraft.blocks.push(makeNoteBlock());
 if(noteHistoryId!==noteId||!noteHistoryPresent)resetNoteHistory();
 content.innerHTML='<section class="note-paper"><header class="note-document-bar"><span class="note-crumb">Info Sheet <span> / </span> '+esc(noteDraft.title)+'</span><div class="note-actions"><span id="noteStatus" role="status">'+(noteDirty?"Unsaved changes":"Saved")+'</span>'+(write?'<div class="note-history-tools"><button id="noteUndo" class="note-quiet" title="Undo (Ctrl+Z)" aria-label="Undo" disabled>↶</button><button id="noteRedo" class="note-quiet" title="Redo (Ctrl+Shift+Z or Ctrl+Y)" aria-label="Redo" disabled>↷</button></div><button id="noteSave" title="Save now" class="note-quiet">Save</button>':'')+'<details class="note-doc-menu"><summary aria-label="Document actions">•••</summary><div><button id="noteCopy">Copy text</button>'+(write?'<button id="noteDuplicate">Duplicate document</button>':'')+((state.member.role==="owner"||state.member.role==="coach"||selected?.author===state.member.id)&&write?'<button id="noteDelete">Delete document</button>':'')+'</div></details></div></header><article class="note-canvas"><input id="noteTitle" class="note-title" aria-label="Document title" maxlength="180" value="'+esc(noteDraft.title)+'" '+(!write?"readonly":"")+'><div id="noteBlocks"></div>'+(write?'<button class="note-new-line" id="noteAdd" title="Insert a block">＋ <span>Type / for commands</span></button>':'')+'</article></section>';
 const on=(id,fn)=>document.getElementById(id)?.addEventListener("click",fn);
 document.getElementById("noteTitle").oninput=e=>{noteDraft.title=e.target.value;document.querySelector(".note-crumb").textContent="Info Sheet / "+noteDraft.title;markNoteDirty("title")};
 document.getElementById("noteTitle").onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();noteFocus(noteDraft.blocks[0].id,true)}};
 on("noteUndo",()=>noteHistoryStep());on("noteRedo",()=>noteHistoryStep(true));updateNoteHistoryButtons();on("noteSave",saveTeamNote);on("noteDuplicate",()=>createTeamNote(true));on("noteAdd",()=>{const b=addNoteBlock("paragraph");if(b)openNoteMenu(b,"insert",noteEditor(b.id))});
 on("noteCopy",async()=>{try{await navigator.clipboard.writeText(noteDraft.title+"\n\n"+noteDraft.blocks.map(b=>notePlain(b.html)+(b.extra?"\n"+notePlain(b.extra):"")+(b.url?"\n"+b.url:"")+(b.cells?"\n"+b.cells.map(r=>r.join("\t")).join("\n"):"")).join("\n\n"));toast("Document copied")}catch{toast("Clipboard permission denied",true)}});
 on("noteDelete",async()=>{if(noteSaving||noteUploads||!confirm("Delete this document?"))return;try{await request({action:"delete",id:noteId});clearTimeout(noteTimer);noteDirty=false;noteId=null;noteDraft=null;resetNoteHistory();await refresh(false);renderTeamNotes();toast("Document deleted")}catch(e){toast(e.message,true)}});
 renderNoteBlocks();
}
function addNoteBlock(type="paragraph",at=noteDraft.blocks.length){
 if(!noteWritable()||noteDraft.blocks.length>=250){toast("Page block limit reached",true);return null}
 const b=makeNoteBlock(type);noteDraft.blocks.splice(at,0,b);markNoteDirty();renderNoteBlocks();noteFocus(b.id,true);return b;
}
function noteEdit(b,key="html",placeholder=""){
 return '<div class="note-content" role="textbox" aria-label="'+esc(noteTypes[b.type]+' '+(key==="extra"?"content":"block"))+'" aria-multiline="true" '+(key==="html"?'data-note-content="'+esc(b.id)+'"':'')+' data-note-field="'+key+'" data-placeholder="'+esc(placeholder)+'" contenteditable="'+(noteWritable()?(["code","mermaid","equation"].includes(b.type)?"plaintext-only":"true"):"false")+'">'+cleanNoteHtml(b[key])+'</div>'
}
function noteRowData(b){return Array.isArray(b.entries)?b.entries:[]}
function noteDataView(b,entries=noteRowData(b)){
 const view=b.view||"table",titles=entries.map(e=>esc(e.name||"Untitled")),item=(e)=>'<div class="note-data-card"><b>'+esc(e.name||"Untitled")+'</b><small>'+esc([e.status,e.date,e.value].filter(Boolean).join(" · "))+'</small><span>'+esc(e.notes||"")+'</span></div>';
 if(view==="board"){const groups=[...new Set(entries.map(e=>e.status||"No status"))];return '<div class="note-data-grid">'+groups.map(g=>'<section><h4>'+esc(g)+'</h4>'+entries.filter(e=>(e.status||"No status")===g).map(item).join("")+'</section>').join("")+'</div>'}
 if(view==="gallery"||view==="feed"||view==="list")return '<div class="note-data-'+view+'">'+entries.map(item).join("")+'</div>';
 if(view==="calendar"||view==="timeline"){return '<div class="note-data-list">'+[...entries].sort((a,c)=>(a.date||"9999").localeCompare(c.date||"9999")).map(e=>'<div class="note-date-row"><time>'+esc(e.date||"No date")+'</time>'+item(e)+'</div>').join("")+'</div>'}
 if(view==="dashboard"){return '<div class="note-data-grid"><div class="note-data-card"><strong>'+entries.length+'</strong>Entries</div><div class="note-data-card"><strong>'+entries.filter(e=>/done|complete/i.test(e.status)).length+'</strong>Completed</div><div class="note-data-card"><strong>'+entries.reduce((a,e)=>a+(Number(e.value)||0),0).toLocaleString()+'</strong>Total value</div></div>'}
 return "";
}
function noteChart(b,entries){
 const values=entries.map(e=>Math.max(0,Number(e.value)||0)),max=Math.max(1,...values),total=values.reduce((a,c)=>a+c,0),colors=["#d4a66e","#a68acb","#82b6a0","#7d9fd7","#cc8290"];let cum=0;
 if(b.view==="number")return '<div class="note-chart-number">'+total.toLocaleString()+'</div>';
 if(b.view==="donut"){const stops=values.map((v,i)=>{const start=cum;cum+=total?v/total*360:0;return colors[i%colors.length]+' '+start+'deg '+cum+'deg'});return '<div class="note-donut" style="--chart:'+ (total?'conic-gradient('+stops.join(",")+')':'#484047')+'"><span>'+total+'</span></div><div class="note-chart-legend">'+entries.map((e,i)=>'<span style="--legend:'+colors[i%colors.length]+'">'+esc(e.name||"Untitled")+' '+values[i]+'</span>').join("")+'</div>'}
 if(b.view==="line"){return '<svg class="note-line-chart" viewBox="0 0 600 150" role="img" aria-label="Line chart"><polyline fill="none" stroke="#d4a66e" stroke-width="3" points="'+values.map((v,i)=>(15+i*570/Math.max(1,values.length-1))+','+(135-v/max*120)).join(" ")+'"/></svg><div class="note-chart-legend">'+entries.map((e,i)=>'<span>'+esc(e.name||"Untitled")+' '+values[i]+'</span>').join("")+'</div>'}
 return '<div class="note-bars '+(b.view==="horizontal bar"?"horizontal":"")+'">'+entries.map((e,i)=>'<div><span>'+esc(e.name||"Untitled")+'</span><i style="--amount:'+values[i]/max*100+'%;--bar:'+colors[i%colors.length]+'"></i><b>'+values[i]+'</b></div>').join("")+'</div>';
}
function noteDataTable(b,entries=noteRowData(b),readOnly=false){
 const write=noteWritable()&&!readOnly,cols=["name","status","date","value","notes","location"];
 return '<div class="note-table-scroll"><table class="note-table"><thead><tr>'+cols.map(c=>'<th>'+c+'</th>').join("")+(write?'<th></th>':'')+'</tr></thead><tbody>'+entries.map((e,i)=>'<tr>'+cols.map(c=>'<td '+(write?'contenteditable="true" data-entry="'+i+'" data-col="'+c+'"':'')+'>'+esc(e[c]||"")+'</td>').join("")+(write?'<td><button data-entry-delete="'+i+'" title="Remove row">×</button></td>':'')+'</tr>').join("")+'</tbody></table></div>'+(write?'<button class="note-quiet" data-entry-add>＋ New row</button>':'');
}
function noteSpecial(b){
 const write=noteWritable(),t=b.type,uploaded=t==="image"&&typeof b.imageId==="string"&&/^[0-9a-f-]{36}$/i.test(b.imageId),u=uploaded?"/api/team?image="+encodeURIComponent(b.imageId):noteUrl(b.url);
 if(t==="divider")return "<hr>";
 if(t==="toc")return '<nav class="note-toc">'+noteDraft.blocks.filter(x=>/^(h[1-4]|toggleh[1-4])$/.test(x.type)).map(x=>'<button data-note-jump="'+esc(x.id)+'">'+esc(notePlain(x.html)||"Untitled heading")+'</button>').join("")+'</nav>';
 if(t==="breadcrumb")return '<div class="note-breadcrumb">Info Sheet / '+esc(noteDraft.title)+'</div>';
 if(t==="pageLink"||t==="synced"||t==="linkedDatabase"){
 const target=noteRecords().find(r=>r.id===b.targetPage),db=target?.data.blocks?.find(x=>x.type==="database");
 return (target?'<button class="note-page-link" data-open-note="'+esc(target.id)+'">▧ '+esc(target.data.title)+' ↗</button>':'<span class="muted">No linked document</span>')+(write?'<button class="note-quiet" data-pick-page>Change</button>':'')+(t==="synced"&&target?'<div class="note-linked-preview">'+(target.data.blocks||[]).map(x=>'<p>'+esc(notePlain(x.html))+'</p>').join("")+'</div>':t==="linkedDatabase"&&db?noteDataView(db)+noteDataTable(db,noteRowData(db),true):"");
 }
 if(["image","video","audio","fileLink","bookmark","embed","button"].includes(t)){
 let media="";if(u){const href=esc(u);if(t==="image")media='<img class="note-media" src="'+href+'" loading="lazy" alt="'+esc(notePlain(b.html)||"Linked image")+'">';else if(t==="video")media='<video class="note-media" controls preload="none" src="'+href+'"></video>';else if(t==="audio")media='<audio controls preload="none" src="'+href+'"></audio>';else media='<a class="note-link-card" target="_blank" rel="noopener noreferrer" href="'+href+'">'+esc(notePlain(b.html)||u)+' ↗</a>'}
 return media+(write?(t==="image"?'<div class="note-image-actions"><label class="note-quiet note-image-upload">'+(u?"Replace image":"Upload image")+'<input type="file" data-note-file accept="image/png,image/jpeg,image/webp" aria-label="Upload image"></label><button class="note-quiet" data-set-url>'+(u?"Use image URL":"Add image URL")+'</button>'+(!u?'<span class="muted">or paste a screenshot</span>':'')+'</div>':'<button class="note-quiet" data-set-url>'+ (u?"Change URL":"Add "+noteTypes[t]+" URL")+'</button>'):'')+(["image","video","audio"].includes(t)?noteEdit(b,"html","Caption…"):"");
 }
 if(t==="table"){const cells=b.cells||[];return '<div class="note-table-scroll"><table class="note-table">'+cells.map((r,i)=>'<tr>'+r.map((c,j)=>'<td '+(write?'contenteditable="true" data-cell="'+i+','+j+'"':'')+'>'+esc(c)+'</td>').join("")+'</tr>').join("")+'</table></div>'+(write?'<button class="note-quiet" data-table-add="row">＋ Row</button><button class="note-quiet" data-table-add="col">＋ Column</button>':'')}
 if(t==="database"||t==="chart"||t==="form"){const entries=noteRowData(b),views=t==="chart"?noteCharts:noteViews;return noteEdit(b,"html",t==="database"?"Database name":t==="chart"?"Chart title":"Form title")+(t==="form"?"":'<select class="note-view" aria-label="Data view" '+(!write?"disabled":"")+'>'+views.map(v=>'<option '+(v===b.view?"selected":"")+'>'+v+'</option>').join("")+'</select>')+(t==="chart"?noteChart(b,entries):t==="database"?noteDataView(b,entries):"")+(t==="form"&&write?'<div class="note-form-fields"><input placeholder="Name" data-form-name><input placeholder="Notes" data-form-notes><button data-form-submit>Submit entry</button></div>':"")+noteDataTable(b,entries)}
 if(t==="columns"||t==="tabs"){const sections=b.sections||[];let active=Math.max(0,Math.min(sections.length-1,(noteRevealBlock===b.id&&noteRevealSection!==null?noteRevealSection:b.active)||0));return (t==="tabs"?'<div class="note-tabs">'+sections.map((s,i)=>'<button data-tab="'+i+'" class="'+(i===active?"selected":"")+'">'+esc(s.title||"Tab "+(i+1))+'</button>').join("")+'</div>':'')+'<div class="note-section-grid '+(t==="tabs"?"single":"")+'">'+sections.map((s,i)=>'<div '+(t==="tabs"&&i!==active?"hidden":"")+'><input data-section-title="'+i+'" aria-label="Section title" value="'+esc(s.title)+'" '+(!write?"readonly":"")+'><div class="note-content" contenteditable="'+write+'" data-section-body="'+i+'" data-placeholder="Write here…">'+cleanNoteHtml(s.html)+'</div></div>').join("")+'</div>'}
 return null;
}
let noteBlockDragId=null;
function clearBlockDropMarks(){document.querySelectorAll(".block-drop-before,.block-drop-after,.note-block-dragging").forEach(row=>row.classList.remove("block-drop-before","block-drop-after","note-block-dragging"))}
function moveNoteBlockTo(from,to,after){
 if(!noteWritable()||!noteDraft||from===to)return;
 const blocks=noteDraft.blocks,old=blocks.findIndex(b=>b.id===from);
 if(old<0||!blocks.some(b=>b.id===to))return;
 const [block]=blocks.splice(old,1),index=blocks.findIndex(b=>b.id===to)+(after?1:0);
 blocks.splice(index,0,block);if(old===index)return;
 noteSelectedBlock=from;markNoteDirty();renderNoteBlocks();document.querySelector('[data-note-block-id="'+CSS.escape(from)+'"] [data-note-options]')?.focus();
}
function renderNoteBlocks(){
 const el=document.getElementById("noteBlocks");if(!el||!noteDraft)return;dismissNoteMenu();noteSelection=null;let n=0;
 el.innerHTML=noteDraft.blocks.map((b,i)=>{
 n=b.type==="number"?n+1:0;const t=b.type,toggle=t.startsWith("toggle"),expanded=!b.collapsed||noteRevealBlock===b.id,special=noteSpecial(b),prefix=t==="bullet"?'<span class="note-prefix">•</span>':t==="number"?'<span class="note-prefix">'+n+'.</span>':t==="check"?'<input type="checkbox" class="note-checkbox" aria-label="Complete task" '+(b.done?"checked":"")+' '+(!noteWritable()?"disabled":"")+'>':toggle?'<button class="note-fold" aria-label="Toggle details" aria-expanded="'+expanded+'">'+(expanded?"▾":"▸")+'</button>':"";
 const color=noteColors[b.color]||"",bg=noteBackgrounds[b.bg]||"";
 return '<div class="note-row'+(noteSelectedBlock===b.id?" note-selected":"")+'" data-note-index="'+i+'" data-note-block-id="'+esc(b.id)+'" tabindex="-1" style="--note-ink:'+color+';--note-bg:'+bg+';--indent:'+Math.min(4,Math.max(0,Number(b.indent)||0))+'"><div class="note-gutter">'+(noteWritable()?'<button data-note-insert title="Insert block" aria-label="Insert block">＋</button><button data-note-options draggable="true" title="Drag to rearrange · click for actions" aria-label="Drag block or open block actions">⠿</button>':'')+'</div><div class="note-block note-'+t+(b.done&&t==="check"?" checked":"")+(special!==null?" note-structured":"")+'">'+(special!==null?special:prefix+noteEdit(b,"html",t==="paragraph"?"Type / for commands":toggle?"Toggle title":noteTypes[t]+"…"))+'</div>'+(toggle&&expanded?'<div class="note-toggle-body">'+noteEdit(b,"extra","Write details…")+'</div>':'')+(noteWritable()?'<button class="note-delete-block" data-note-delete title="Delete block" aria-label="Delete '+esc(noteTypes[b.type])+' block">×</button>':'')+'</div>';
 }).join("");
 el.querySelectorAll(".note-row").forEach(row=>{
 const b=noteDraft.blocks[Number(row.dataset.noteIndex)],write=noteWritable(),on=(selector,fn)=>row.querySelector(selector)?.addEventListener("click",fn);
 row.addEventListener("focusin",()=>selectNoteBlock(b.id));row.addEventListener("pointerdown",e=>{selectNoteBlock(b.id);if(write&&!e.target.closest("button,a,input,select,textarea,[contenteditable],audio,video,label")&&row.querySelector(".note-structured"))row.focus({preventScroll:true})});
 on("[data-note-delete]",()=>deleteNoteBlock(b.id));
 const file=row.querySelector("[data-note-file]");if(file)file.onchange=()=>{if(file.files?.[0])insertNoteScreenshot(file.files[0],b.id,true)};
 on("[data-note-insert]",e=>openNoteMenu(b,"after",e.currentTarget));on("[data-note-options]",e=>openNoteMenu(b,"actions",e.currentTarget));
 on(".note-fold",()=>{const wasOpen=!b.collapsed||noteRevealBlock===b.id;if(noteRevealBlock===b.id){noteRevealBlock=null;noteRevealSection=null}b.collapsed=wasOpen;if(write)markNoteDirty();renderNoteBlocks()});
 on("[data-open-note]",()=>selectNote(b.targetPage));on("[data-pick-page]",()=>pickNotePage(b));on("[data-set-url]",()=>setNoteUrl(b));
 row.querySelectorAll("[data-note-jump]").forEach(x=>x.onclick=()=>noteEditor(x.dataset.noteJump)?.scrollIntoView({behavior:"smooth",block:"center"}));
 if(!write)return;
 const grip=row.querySelector("[data-note-options]");
 grip.ondragstart=e=>{dismissNoteMenu();noteBlockDragId=b.id;selectNoteBlock(b.id);e.dataTransfer.effectAllowed="move";e.dataTransfer.setData("application/x-stratboard-block",b.id);row.classList.add("note-block-dragging")};
 grip.ondragend=()=>{noteBlockDragId=null;clearBlockDropMarks()};
 grip.onkeydown=e=>{if(e.altKey&&["ArrowUp","ArrowDown"].includes(e.key)){e.preventDefault();const i=noteDraft.blocks.indexOf(b),other=noteDraft.blocks[i+(e.key==="ArrowUp"?-1:1)];if(other)moveNoteBlockTo(b.id,other.id,e.key==="ArrowDown")}};
 row.ondragover=e=>{if(!noteBlockDragId||noteBlockDragId===b.id)return;e.preventDefault();e.dataTransfer.dropEffect="move";document.querySelectorAll(".block-drop-before,.block-drop-after").forEach(x=>x.classList.remove("block-drop-before","block-drop-after"));const r=row.getBoundingClientRect();row.classList.add(e.clientY<r.top+r.height/2?"block-drop-before":"block-drop-after")};
 row.ondragleave=e=>{if(!row.contains(e.relatedTarget))row.classList.remove("block-drop-before","block-drop-after")};
 row.ondrop=e=>{if(!noteBlockDragId)return;e.preventDefault();e.stopPropagation();const from=noteBlockDragId;noteBlockDragId=null;clearBlockDropMarks();const r=row.getBoundingClientRect();moveNoteBlockTo(from,b.id,e.clientY>=r.top+r.height/2)};
 row.querySelectorAll("[data-note-field]").forEach(edit=>{
 const key=edit.dataset.noteField,capture=()=>{const s=getSelection();if(s.rangeCount&&edit.contains(s.anchorNode)&&edit.contains(s.focusNode))noteSelection={edit,range:s.getRangeAt(0).cloneRange()}};
 edit.oninput=()=>{b[key]=cleanNoteHtml(edit.innerHTML);markNoteDirty("text:"+b.id+":"+key);capture();if(key==="html")detectNoteSlash(b,edit)};
 edit.onkeyup=capture;edit.onmouseup=capture;edit.onfocus=capture;edit.onpaste=notePasteText;edit.ondrop=e=>e.preventDefault();
 edit.onkeydown=e=>{if(noteMenu&&noteMenuKey(e))return;if((e.ctrlKey||e.metaKey)&&e.key==="s"){e.preventDefault();saveTeamNote();return}if(key==="extra")return;
 const i=noteDraft.blocks.indexOf(b);
 if(e.key==="Enter"&&!e.shiftKey&&row.querySelector(".note-structured")){e.preventDefault();addNoteBlock("paragraph",i+1);return}
 if(e.key==="Enter"&&!e.shiftKey&&!["code","mermaid","equation"].includes(b.type)){e.preventDefault();if(noteDraft.blocks.length>=250)return;const s=getSelection(),r=s.rangeCount?s.getRangeAt(0):null;if(!r||!edit.contains(r.startContainer))return;r.deleteContents();const tail=document.createRange();tail.selectNodeContents(edit);tail.setStart(r.startContainer,r.startOffset);const tmp=document.createElement("div");tmp.append(tail.extractContents());b.html=cleanNoteHtml(edit.innerHTML);const list=["bullet","number","check"].includes(b.type);if(list&&!notePlain(b.html).trim()&&!notePlain(tmp.innerHTML).trim()){b.type="paragraph";markNoteDirty();renderNoteBlocks();noteFocus(b.id);return}const next=makeNoteBlock(list?b.type:"paragraph");next.html=cleanNoteHtml(tmp.innerHTML);next.indent=b.indent;noteDraft.blocks.splice(i+1,0,next);markNoteDirty();renderNoteBlocks();noteFocus(next.id,true)}
 else if(e.key==="Backspace"&&!notePlain(edit.innerHTML).trim()&&i>0){e.preventDefault();deleteNoteBlock(b.id,true)}
 else if(e.key==="Backspace"&&i>0&&noteCaretAtStart(edit)&&!row.querySelector(".note-structured")){const prev=noteDraft.blocks[i-1],prevEdit=noteEditor(prev.id);if(prevEdit&&!prevEdit.closest(".note-structured")&&!prev.type.startsWith("toggle")&&!b.type.startsWith("toggle")){e.preventDefault();const offset=notePlain(prev.html).length;prev.html=cleanNoteHtml(prev.html+b.html);noteDraft.blocks.splice(i,1);markNoteDirty();renderNoteBlocks();noteFocusOffset(prev.id,offset)}}
 else if(e.key==="Tab"&&["bullet","number","check"].includes(b.type)){e.preventDefault();b.indent=Math.max(0,Math.min(4,(Number(b.indent)||0)+(e.shiftKey?-1:1)));markNoteDirty();renderNoteBlocks();noteFocus(b.id)}
 };
 });
 row.querySelector(".note-checkbox")?.addEventListener("change",e=>{b.done=e.target.checked;row.querySelector(".note-block").classList.toggle("checked",b.done);markNoteDirty()});
 row.querySelectorAll("[data-cell]").forEach(x=>x.oninput=()=>{const [i,j]=x.dataset.cell.split(",").map(Number);b.cells[i][j]=x.textContent.slice(0,10000);markNoteDirty("cell:"+b.id+":"+i+":"+j)});
 row.querySelectorAll("[data-table-add]").forEach(x=>x.onclick=()=>{if(x.dataset.tableAdd==="row"&&b.cells.length<100)b.cells.push(b.cells[0].map(()=>""));if(x.dataset.tableAdd==="col"&&b.cells[0].length<12)b.cells.forEach(r=>r.push(""));markNoteDirty();renderNoteBlocks()});
 row.querySelector(".note-view")?.addEventListener("change",e=>{b.view=e.target.value;markNoteDirty();renderNoteBlocks()});
 row.querySelectorAll("[data-entry]").forEach(x=>{x.oninput=()=>{b.entries[Number(x.dataset.entry)][x.dataset.col]=x.textContent.slice(0,10000);markNoteDirty("entry:"+b.id+":"+x.dataset.entry+":"+x.dataset.col)};x.onblur=()=>{if(b.type==="chart"||b.view!=="table")noteRefreshVisualization(row,b)}});
 on("[data-entry-add]",()=>{if(b.entries.length>=100)return;b.entries.push(noteEntry());markNoteDirty();renderNoteBlocks()});
 row.querySelectorAll("[data-entry-delete]").forEach(x=>x.onclick=()=>{b.entries.splice(Number(x.dataset.entryDelete),1);markNoteDirty();renderNoteBlocks()});
 on("[data-form-submit]",()=>{if(b.entries.length>=100)return;const name=row.querySelector("[data-form-name]").value.trim();if(!name)return;b.entries.push({...noteEntry(),name,notes:row.querySelector("[data-form-notes]").value});markNoteDirty();renderNoteBlocks()});
 row.querySelectorAll("[data-tab]").forEach(x=>x.onclick=()=>{if(noteRevealBlock===b.id){noteRevealBlock=null;noteRevealSection=null}b.active=Number(x.dataset.tab);markNoteDirty();renderNoteBlocks()});
 row.querySelectorAll("[data-section-title]").forEach(x=>x.oninput=()=>{b.sections[Number(x.dataset.sectionTitle)].title=x.value;markNoteDirty("section-title:"+b.id+":"+x.dataset.sectionTitle)});
 row.querySelectorAll("[data-section-body]").forEach(x=>{x.oninput=()=>{b.sections[Number(x.dataset.sectionBody)].html=cleanNoteHtml(x.innerHTML);markNoteDirty("section:"+b.id+":"+x.dataset.sectionBody)};x.onpaste=notePasteText});
 });
}
function noteRefreshVisualization(row,b){const old=row.querySelector(".note-bars,.note-donut,.note-line-chart,.note-chart-number,.note-data-grid,.note-data-gallery,.note-data-feed,.note-data-list");if(!old)return;const div=document.createElement("div");div.innerHTML=b.type==="chart"?noteChart(b,noteRowData(b)):noteDataView(b);if(div.firstElementChild){const legend=row.querySelector(".note-chart-legend");if(legend)legend.remove();old.replaceWith(...div.childNodes)}}
function noteEntry(){return {name:"",status:"",date:"",value:"",notes:"",location:""}}
function setNoteUrl(b){const value=prompt("HTTP(S) URL",b.url||"");if(value===null)return;const u=noteUrl(value);if(!u){toast("Enter a valid HTTP or HTTPS URL",true);return}b.url=u;delete b.imageId;markNoteDirty();renderNoteBlocks()}
function pickNotePage(b){const rows=noteRecords().filter(r=>r.id!==noteId);if(!rows.length){toast("Create another document first",true);return}const answer=prompt("Choose a document by number:\n"+rows.map((r,i)=>(i+1)+". "+r.data.title).join("\n"));const r=rows[Number(answer)-1];if(r){b.targetPage=r.id;markNoteDirty();renderNoteBlocks()}}
const noteCommands=[];
function noteCmd(group,label,type,icon,options={}){noteCommands.push({group,label,type,icon,...options})}
for(const [type,icon] of Object.entries({paragraph:"T",h1:"H1",h2:"H2",h3:"H3",h4:"H4",bullet:"•",number:"1.",check:"☑",toggle:"▸",quote:"❝",callout:"!",table:"▤",divider:"—",pageLink:"↗"}))noteCmd("Writing",noteTypes[type],type,icon);
noteCmd("Writing","Page","newPage","▧");
for(const [type,icon] of Object.entries({image:"▧",video:"▷",audio:"♪",code:"</>",fileLink:"↗",bookmark:"♧",embed:"↗"}))noteCmd("Media & links",noteTypes[type],type,icon);
for(const view of noteViews)noteCmd("Data views",view[0].toUpperCase()+view.slice(1)+" view","database","▤",{view});
noteCmd("Data views","Database – inline","database","▤",{view:"table"});noteCmd("Data views","Database – full page","newDatabase","▧");
noteCmd("Data views","Linked database","linkedDatabase","↗");noteCmd("Data views","Entry form","form","▤");
for(const view of noteCharts)noteCmd("Charts",view[0].toUpperCase()+view.slice(1)+" chart","chart","▥",{view});
for(const [type,icon] of Object.entries({toc:"≡",equation:"∑",button:"↗",breadcrumb:"›",tabs:"▣",synced:"↔",toggleh1:"▸H1",toggleh2:"▸H2",toggleh3:"▸H3",toggleh4:"▸H4",mermaid:"◇"}))noteCmd("Advanced",noteTypes[type],type,icon);
for(let i=2;i<=5;i++)noteCmd("Layout",i+" columns","columns","▥",{count:i});
for(const [label,type,icon] of [["Mention a person","mentionPerson","@"],["Mention a page","mentionPage","@"],["Date","date","◷"],["Emoji","emoji","☺"],["Inline equation","inlineEquation","∑"]])noteCmd("Inline",label,type,icon);
for(const color of Object.keys(noteColors))noteCmd("Text color",color[0].toUpperCase()+color.slice(1)+" text","color","A",{color});
for(const color of Object.keys(noteBackgrounds))noteCmd("Background color",color[0].toUpperCase()+color.slice(1)+" background","bg","■",{color});
function dismissNoteMenu(){document.getElementById("noteSlashMenu")?.remove();noteMenu=null}
function detectNoteSlash(b,edit){
 const s=getSelection();if(!s.rangeCount||!s.isCollapsed||s.anchorNode?.nodeType!==3||!edit.contains(s.anchorNode)){if(noteMenu?.mode==="slash")dismissNoteMenu();return}
 const before=s.anchorNode.textContent.slice(0,s.anchorOffset),m=before.match(/(?:^|\s)\/([^/\n]{0,60})$/);
 if(!m){if(noteMenu?.mode==="slash")dismissNoteMenu();return}
 const range=document.createRange();range.setStart(s.anchorNode,s.anchorOffset-m[1].length-1);range.setEnd(s.anchorNode,s.anchorOffset);
 if(noteMenu?.mode==="slash"&&noteMenu.b===b){noteMenu.range=range;noteMenu.query=m[1];noteMenuFocus=0;drawNoteMenu();return}
 openNoteMenu(b,"slash",edit,range,m[1]);
}
function openNoteMenu(b,mode,anchor,range=null,query=""){
 if(!noteWritable())return;dismissNoteMenu();noteMenu={b,mode,anchor,range,query,items:[]};noteMenuFocus=0;
 const menu=document.createElement("div");menu.id="noteSlashMenu";menu.className="note-slash-menu";menu.setAttribute("role","dialog");menu.setAttribute("aria-label",mode==="actions"?"Block actions":"Insert block");document.body.append(menu);
 if(mode!=="slash"){const input=document.createElement("input");input.placeholder="Search commands…";input.setAttribute("aria-label","Search commands");input.oninput=()=>{noteMenu.query=input.value;noteMenuFocus=0;drawNoteMenu()};input.onkeydown=noteMenuKey;menu.append(input)}
 const list=document.createElement("div");list.className="note-menu-list";list.setAttribute("role","listbox");menu.append(list);const hint=document.createElement("div");hint.className="note-menu-foot";hint.textContent="↑ ↓ Navigate   ·   Enter Select   ·   Esc Close";menu.append(hint);
 drawNoteMenu();const rect=(range?.getBoundingClientRect()||anchor.getBoundingClientRect());menu.style.left=Math.max(8,Math.min(rect.left,window.innerWidth-menu.offsetWidth-8))+"px";menu.style.top=Math.max(8,Math.min(rect.bottom+7,window.innerHeight-menu.offsetHeight-8))+"px";if(rect.bottom+menu.offsetHeight>window.innerHeight&&rect.top>menu.offsetHeight)menu.style.top=rect.top-menu.offsetHeight-7+"px";
 if(mode!=="slash")menu.querySelector("input")?.focus();
}
function drawNoteMenu(){
 if(!noteMenu)return;const {mode,query,b}=noteMenu,q=query.toLowerCase().trim();
 const extra=mode==="actions"?[{group:"Block actions",label:"Move up",type:"moveUp",icon:"↑"},{group:"Block actions",label:"Move down",type:"moveDown",icon:"↓"},{group:"Block actions",label:"Duplicate block",type:"duplicate",icon:"⧉"},{group:"Block actions",label:"Delete block",type:"delete",icon:"×"}]:[];
 const items=[...extra,...noteCommands].filter(c=>!q||(c.label+" "+c.group+" "+c.type+(c.type==="check"?" checklist todo task checkbox":"")).toLowerCase().includes(q));noteMenu.items=items;noteMenuFocus=Math.max(0,Math.min(noteMenuFocus,items.length-1));
 const list=document.querySelector("#noteSlashMenu .note-menu-list");if(!list)return;let group="";
 list.innerHTML=items.map((c,i)=>{const heading=c.group!==group?'<div class="note-menu-group">'+esc(group=c.group)+'</div>':"";return heading+'<button type="button" role="option" aria-selected="'+(i===noteMenuFocus)+'" data-command="'+i+'"><span class="note-command-icon" style="color:'+((c.type==="color"||c.type==="bg")?noteColors[c.color]||"inherit":"inherit")+'">'+esc(c.icon)+'</span><span>'+esc(c.label)+'</span>'+(mode==="actions"&&c.type===b.type?' <span class="note-current">✓</span>':'')+'</button>'}).join("")||'<div class="note-menu-group">No matching commands</div>';
 list.querySelectorAll("button").forEach(x=>{x.onmousedown=e=>e.preventDefault();x.onclick=()=>applyNoteCommand(items[Number(x.dataset.command)])});
 list.querySelector('[aria-selected="true"]')?.scrollIntoView({block:"nearest"});
}
function noteMenuKey(e){if(!noteMenu)return false;if(e.key==="Escape"){e.preventDefault();const id=noteMenu.b.id,mode=noteMenu.mode;dismissNoteMenu();if(mode!=="slash")noteFocus(id);return true}
 if(e.key==="ArrowDown"||e.key==="ArrowUp"){e.preventDefault();const len=noteMenu.items.length;if(len){noteMenuFocus=(noteMenuFocus+(e.key==="ArrowDown"?1:-1)+len)%len;drawNoteMenu()}return true}
 if(e.key==="Enter"&&noteMenu.items.length){e.preventDefault();applyNoteCommand(noteMenu.items[noteMenuFocus]);return true}return false}
async function makeLinkedNote(b,db){
 const title=prompt(db?"Database page name":"New document name","Untitled page")?.trim();if(!title)return;
 const block=makeNoteBlock(db?"database":"paragraph");if(db){block.view="table";block.entries=[]}
 try{const result=await request({action:"create",kind:"teamnote",data:{title:title.slice(0,180),blocks:[block]}});await refresh(false);b.type="pageLink";b.targetPage=result.id;markNoteDirty();updateNoteList();renderNoteBlocks()}catch(e){toast(e.message,true)}
}
function applyNoteCommand(c){
 if(!noteMenu||!c)return;const {b:original,mode,range}=noteMenu;const index=noteDraft.blocks.indexOf(original);if(index<0)return;
 if(range&&range.startContainer.isConnected){range.deleteContents();const ed=noteEditor(original.id);if(ed)original.html=cleanNoteHtml(ed.innerHTML);noteHistoryPresent=JSON.stringify(noteDraft);noteHistoryGroup=""}
 dismissNoteMenu();let b=original;
 if(c.type==="moveUp"||c.type==="moveDown"){const j=index+(c.type==="moveUp"?-1:1);if(j>=0&&j<noteDraft.blocks.length)[noteDraft.blocks[index],noteDraft.blocks[j]]=[noteDraft.blocks[j],noteDraft.blocks[index]];markNoteDirty();renderNoteBlocks();noteFocus(b.id);return}
 if(c.type==="delete"){deleteNoteBlock(b.id);return}
 if(c.type==="duplicate"){if(noteDraft.blocks.length<250)noteDraft.blocks.splice(index+1,0,{...structuredClone(b),id:crypto.randomUUID()});if(!noteDraft.blocks.length)noteDraft.blocks.push(makeNoteBlock());markNoteDirty();renderNoteBlocks();return}
 if(c.type==="color"||c.type==="bg"){b[c.type]=c.color;markNoteDirty();renderNoteBlocks();noteFocus(b.id);return}
 if(["mentionPerson","mentionPage","date","emoji","inlineEquation"].includes(c.type)){
 const val=prompt(({mentionPerson:"Player name",mentionPage:"Document name",date:"Date (YYYY-MM-DD)",emoji:"Emoji",inlineEquation:"Equation"})[c.type],c.type==="date"?new Date().toISOString().slice(0,10):"");if(val)b.html=cleanNoteHtml(b.html+esc(c.type.startsWith("mention")?"@"+val:val));markNoteDirty();renderNoteBlocks();noteFocus(b.id);return}
 if(mode==="after"){if(noteDraft.blocks.length>=250)return;b=makeNoteBlock();noteDraft.blocks.splice(index+1,0,b)}
 if(c.type==="newPage"||c.type==="newDatabase"){markNoteDirty();renderNoteBlocks();makeLinkedNote(b,c.type==="newDatabase");return}
 b.type=c.type;if(c.view)b.view=c.view;
 if(c.type==="table"&&!b.cells)b.cells=[["",""],["",""]];
 if(["database","chart","form"].includes(c.type)&&!b.entries)b.entries=[noteEntry()];
 if(["tabs","columns"].includes(c.type)&&!b.sections)b.sections=Array.from({length:c.count||2},(_,i)=>({title:c.type==="tabs"?"Tab "+(i+1):"",html:i===0?b.html:""}));
 markNoteDirty();renderNoteBlocks();noteFocus(b.id);
 if(["pageLink","synced","linkedDatabase"].includes(b.type))pickNotePage(b);
}
document.addEventListener("pointerdown",e=>{if(noteMenu&&!e.target.closest("#noteSlashMenu,[data-note-options],[data-note-insert]")&&!noteMenu.anchor.contains(e.target))dismissNoteMenu()});
window.addEventListener("resize",dismissNoteMenu);
document.addEventListener("selectionchange",()=>{
 const old=document.getElementById("noteFormatBubble");old?.remove();if(typeof page==="undefined"||page!=="teamnote"||!noteWritable()||noteMenu)return;const s=getSelection();if(!s.rangeCount||s.isCollapsed)return;const a=s.anchorNode?.parentElement?.closest("[data-note-field]"),f=s.focusNode?.parentElement?.closest("[data-note-field]");if(!a||a!==f)return;
 const range=s.getRangeAt(0).cloneRange();noteSelection={edit:a,range};const rect=range.getBoundingClientRect(),box=document.createElement("div");box.id="noteFormatBubble";box.className="note-format-bubble";box.innerHTML='<button data-f="bold" title="Bold"><b>B</b></button><button data-f="italic" title="Italic"><i>I</i></button><button data-f="underline" title="Underline"><u>U</u></button><button data-f="strikeThrough" title="Strikethrough"><s>S</s></button><button data-f="createLink" title="Link">↗</button><button data-f="removeFormat" title="Clear formatting">×</button>';document.body.append(box);box.style.left=Math.max(8,Math.min(rect.left,innerWidth-box.offsetWidth-8))+"px";box.style.top=Math.max(8,rect.top-box.offsetHeight-7)+"px";box.querySelectorAll("button").forEach(x=>{x.onmousedown=e=>e.preventDefault();x.onclick=()=>formatNote(x.dataset.f)})
});

// Block selection is independent from the caret inside editable text.
function selectNoteBlock(id){
 noteSelectedBlock=id;
 document.querySelectorAll(".note-row").forEach(row=>row.classList.toggle("note-selected",row.dataset.noteBlockId===id));
}
function deleteNoteBlock(id,preferPrevious=false){
 if(!noteWritable()||!noteDraft)return;const i=noteDraft.blocks.findIndex(b=>b.id===id);if(i<0)return;
 noteDraft.blocks.splice(i,1);if(!noteDraft.blocks.length)noteDraft.blocks.push(makeNoteBlock());
 const next=noteDraft.blocks[Math.max(0,Math.min(preferPrevious?i-1:i,noteDraft.blocks.length-1))];
 noteSelectedBlock=next.id;markNoteDirty();renderNoteBlocks();noteFocus(next.id,!preferPrevious);
}
function noteCaretAtStart(edit){
 const s=getSelection();if(!s.rangeCount||!s.isCollapsed||!edit.contains(s.anchorNode))return false;
 const r=document.createRange();r.selectNodeContents(edit);r.setEnd(s.anchorNode,s.anchorOffset);return r.toString().length===0;
}
function noteFocusOffset(id,offset){
 noteFocus(id,true);const edit=noteEditor(id);if(!edit)return;
 const w=document.createTreeWalker(edit,NodeFilter.SHOW_TEXT);let node;while((node=w.nextNode())){if(offset<=node.length){const r=document.createRange();r.setStart(node,offset);r.collapse(true);const s=getSelection();s.removeAllRanges();s.addRange(r);return}offset-=node.length}noteFocus(id);
}
function notePasteText(e){
 if(e.defaultPrevented)return;e.preventDefault();
 const html=e.clipboardData?.getData("text/html"),plain=e.clipboardData?.getData("text/plain")||"";
 const safe=html?cleanNoteHtml(html):"";
 if(safe&&notePlain(safe).trim()&&e.currentTarget.getAttribute("contenteditable")!=="plaintext-only")document.execCommand("insertHTML",false,safe);
 else document.execCommand("insertText",false,plain);
}
// Browser-side raster conversion keeps clipboard uploads small and strips metadata.
async function encodeNoteImage(file){
 if(!file||!/^image\/(png|jpeg|webp|bmp|gif)$/i.test(file.type)||file.size>30*1024*1024)throw Error("Choose a raster image under 30 MB.");
 const url=URL.createObjectURL(file);let img;
 try{img=await new Promise((resolve,reject)=>{const im=new Image();im.onload=()=>resolve(im);im.onerror=()=>reject(Error("Could not read the screenshot."));im.src=url});}
 finally{URL.revokeObjectURL(url)}
 if(!img.naturalWidth||!img.naturalHeight)throw Error("Empty image.");
 const c=document.createElement("canvas"),ctx=c.getContext("2d");if(!ctx)throw Error("Image conversion is unavailable.");
 let size=Math.min(1,2000/Math.max(img.naturalWidth,img.naturalHeight));
 for(let attempt=0;attempt<7;attempt++){
  c.width=Math.max(1,Math.round(img.naturalWidth*size));c.height=Math.max(1,Math.round(img.naturalHeight*size));ctx.drawImage(img,0,0,c.width,c.height);
  for(const quality of [.92,.82,.7,.56]){
   const data=c.toDataURL("image/webp",quality),match=data.match(/^data:(image\/(?:webp|png|jpeg));base64,(.+)$/);
   if(match&&match[2].length<=1000000)return {mime:match[1],base64:match[2]};
  }
  size*=.78;
 }
 throw Error("Screenshot is too large to store. Try cropping it first.");
}
async function insertNoteScreenshot(file,anchorId=noteSelectedBlock,replace=false){
 if(!noteWritable()||!noteId||!noteDraft)return;
 const pageId=noteId;if(noteUploads){toast("Wait for the current image upload to finish.",true);return}
 if(noteDraft.blocks.length>=250&&!replace){toast("Page block limit reached",true);return}
 noteUploads++;updateNoteHistoryButtons();noteStatus("Uploading image…");
 try{
  const encoded=await encodeNoteImage(file);
  const result=await request({action:"noteImageUpload",noteId:pageId,...encoded});
  if(noteId!==pageId||!noteDraft)return;
  if(!result.id)throw Error("Upload did not return an image.");
  dismissNoteMenu();
  const anchor=noteBlock(anchorId),i=anchor?noteDraft.blocks.indexOf(anchor):-1;
  let b;
  if(anchor&&(replace&&anchor.type==="image"||anchor.type==="paragraph"&&!notePlain(anchor.html).trim())){b=anchor;b.type="image";}
  else{if(noteDraft.blocks.length>=250)throw Error("Page block limit reached");b=makeNoteBlock("image");noteDraft.blocks.splice(i<0?noteDraft.blocks.length:i+1,0,b)}
  b.imageId=result.id;delete b.url;
  const pos=noteDraft.blocks.indexOf(b);let next=noteDraft.blocks[pos+1];
  if(!replace&&!next&&noteDraft.blocks.length<250){next=makeNoteBlock();noteDraft.blocks.push(next)}
  markNoteDirty();renderNoteBlocks();noteFocus(replace?b.id:next?.id||b.id,true);toast("Screenshot inserted");
 }catch(e){toast(e.message||"Unable to upload screenshot",true)}
 finally{noteUploads--;updateNoteHistoryButtons();noteStatus(noteConflict?"Conflict — copy or reload before editing again":noteDirty?"Unsaved changes":"Saved")}
}
document.addEventListener("paste",e=>{
 if(typeof page==="undefined"||page!=="teamnote"||!noteWritable()||!noteDraft)return;
 const target=e.target;if(!target.closest?.(".note-paper")&&target!==document.body)return;
 const file=Array.from(e.clipboardData?.items||[]).find(x=>x.kind==="file"&&x.type.startsWith("image/"))?.getAsFile()||Array.from(e.clipboardData?.files||[]).find(x=>x.type.startsWith("image/"));
 if(!file)return;e.preventDefault();e.stopPropagation();
 const anchor=target.closest?.("[data-note-block-id]")?.dataset.noteBlockId||noteSelectedBlock;
 insertNoteScreenshot(file,anchor);
},true);
document.addEventListener("keydown",e=>{
 if(typeof page==="undefined"||page!=="teamnote"||!noteWritable()||!noteDraft)return;
 const target=e.target,inEditor=target.closest?.(".note-paper,#noteSlashMenu,#noteFormatBubble"),mod=e.ctrlKey||e.metaKey,key=e.key.toLowerCase();
 if(!inEditor)return;
 if(mod&&!e.altKey&&(key==="z"||key==="y")){e.preventDefault();e.stopPropagation();dismissNoteMenu();noteHistoryStep(key==="y"||e.shiftKey);return}
 if(mod&&key==="s"){e.preventDefault();e.stopPropagation();saveTeamNote();return}
 const row=target.closest?.(".note-row");
 if(row&&e.key==="Escape"&&!noteMenu&&target!==row){e.preventDefault();e.stopPropagation();selectNoteBlock(row.dataset.noteBlockId);row.focus({preventScroll:true});return}
 if(row&&target===row&&(e.key==="Delete"||e.key==="Backspace")){e.preventDefault();e.stopPropagation();deleteNoteBlock(row.dataset.noteBlockId);return}
 if(row&&target===row&&e.key==="Enter"){e.preventDefault();addNoteBlock("paragraph",Number(row.dataset.noteIndex)+1)}
},true);
document.addEventListener("beforeinput",e=>{
 if(typeof page==="undefined"||page!=="teamnote"||!noteWritable()||!e.target.closest?.(".note-paper")||!["historyUndo","historyRedo"].includes(e.inputType))return;
 e.preventDefault();noteHistoryStep(e.inputType==="historyRedo");
},true);
