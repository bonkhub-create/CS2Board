"use strict";
// Team documents share the existing records API and optimistic version checks.
const noteTypes={paragraph:"Text",h1:"Heading 1",h2:"Heading 2",h3:"Heading 3",bullet:"Bulleted list",number:"Numbered list",check:"To-do list",quote:"Quote",callout:"Callout",code:"Code",divider:"Divider",h4:"Heading 4",toggle:"Toggle list",toggleh1:"Toggle heading 1",toggleh2:"Toggle heading 2",toggleh3:"Toggle heading 3",toggleh4:"Toggle heading 4",pageLink:"Link to page",table:"Table",image:"Image",video:"Video",audio:"Audio",fileLink:"File link",bookmark:"Web bookmark",embed:"Embed link",database:"Database",chart:"Chart",toc:"Table of contents",equation:"Block equation",button:"Link button",breadcrumb:"Breadcrumb",tabs:"Tabs",columns:"Columns",mermaid:"Mermaid source",synced:"Linked page excerpt",linkedDatabase:"Linked database",form:"Entry form"};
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
 if(noteDirty||noteSaving){if(!leaveTeamNotes())return;}
 const row=noteRecords().find(r=>r.id===id);if(!row)return;
 noteId=row.id;noteVersion=row.version;noteDraft={title:row.data.title,blocks:Array.isArray(row.data.blocks)?row.data.blocks.map(b=>normalizeNote(b)):[]};
 noteDirty=false;noteConflict=false;noteSelection=null;renderTeamNotes();
}
function leaveTeamNotes(){
 if(noteSaving){toast("Wait for the current save to finish.",true);return false;}
 if(noteDirty&&!confirm("You have unsaved team page changes. Discard them?"))return false;
 dismissNoteMenu();clearTimeout(noteTimer);noteId=null;noteDraft=null;noteDirty=false;noteConflict=false;noteSelection=null;return true;
}
function noteStatus(msg){const el=document.getElementById("noteStatus");if(el)el.textContent=msg;}
function markNoteDirty(){if(!noteWritable()||!noteDraft)return;noteDirty=true;noteEpoch++;noteStatus(noteConflict?"Conflict — copy or reload before editing again":"Unsaved changes");clearTimeout(noteTimer);if(!noteConflict)noteTimer=setTimeout(()=>saveTeamNote(),850)}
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
function updateNoteList(){
 const list=document.getElementById("notePageList");if(!list||noteDragId)return;
 const q=noteSearch.trim().toLowerCase(),rows=noteRecords().filter(r=>!q||r.data.title.toLowerCase().includes(q)||(r.data.blocks||[]).some(b=>notePlain(b.html).toLowerCase().includes(q))),order=canOrderNotes()&&rows.length>1;
 list.innerHTML=rows.length?rows.map((r,i)=>'<div class="note-page-row" '+(order?'draggable="true" data-order-id="'+esc(r.id)+'"':'')+'><button class="note-page '+(r.id===noteId?"selected":"")+'" data-note-id="'+esc(r.id)+'" '+(order?'title="Drag to reorder, or use Alt + Up / Down"':'')+'><span>▧</span><span class="note-page-name">'+esc(r.data.title)+'</span>'+(order?'<span class="note-page-grip" aria-hidden="true">⠿</span>':'')+'</button>'+(order?'<div class="note-order-arrows"><button type="button" data-note-step="-1" aria-label="Move '+esc(r.data.title)+' up" '+(i===0?"disabled":"")+' title="Move up">↑</button><button type="button" data-note-step="1" aria-label="Move '+esc(r.data.title)+' down" '+(i===rows.length-1?"disabled":"")+' title="Move down">↓</button></div>':'')+'</div>').join(""):'<p class="muted">No pages found.</p>';
 list.querySelectorAll("[data-note-id]").forEach(b=>{b.onclick=()=>{if(!noteDragId)selectNote(b.dataset.noteId)};b.onkeydown=e=>{if(order&&e.altKey&&(e.key==="ArrowUp"||e.key==="ArrowDown")){e.preventDefault();moveNoteBy(b.dataset.noteId,e.key==="ArrowUp"?-1:1,true)}}});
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
window.addEventListener("beforeunload",e=>{if(noteDirty||noteSaving){e.preventDefault();e.returnValue="";}});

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
function noteFocus(id,atStart=false){const e=noteEditor(id);if(!e)return;e.focus();const r=document.createRange();r.selectNodeContents(e);r.collapse(atStart);const s=getSelection();s.removeAllRanges();s.addRange(r)}
function renderTeamNotes(){
 dismissNoteMenu();
 if(!noteDraft&&noteRecords().length){const r=noteRecords()[0];noteId=r.id;noteVersion=r.version;noteDraft={title:r.data.title,blocks:(r.data.blocks||[]).map(normalizeNote)}}
 const write=noteWritable(),selected=noteRecords().find(r=>r.id===noteId),sidebar=document.getElementById("noteSidebar");
 sidebar.innerHTML='<div class="note-side-head"><span>DOCUMENTS</span>'+(write?'<button id="noteNew" title="New document" aria-label="New document">＋</button>':'')+'</div><input id="noteSearch" aria-label="Search documents" placeholder="Find a document…" value="'+esc(noteSearch)+'"><div id="notePageList"></div>';
 updateNoteList();sidebar.querySelector("#noteSearch").oninput=e=>{noteSearch=e.target.value;updateNoteList()};sidebar.querySelector("#noteNew")?.addEventListener("click",()=>createTeamNote());
 const content=document.getElementById("content");
 if(!noteDraft){content.innerHTML='<div class="note-canvas note-empty"><h1>Team pages</h1><p class="muted">Your team’s shared documents.</p>'+(write?'<button id="noteFirst" class="button primary">Create document</button>':'')+'</div>';document.getElementById("noteFirst")?.addEventListener("click",()=>createTeamNote());return}
 if(!noteDraft.blocks.length)noteDraft.blocks.push(makeNoteBlock());
 content.innerHTML='<section class="note-paper"><header class="note-document-bar"><span class="note-crumb">Team pages <span> / </span> '+esc(noteDraft.title)+'</span><div class="note-actions"><span id="noteStatus" role="status">'+(noteDirty?"Unsaved changes":"Saved")+'</span>'+(write?'<button id="noteSave" title="Save now" class="note-quiet">Save</button>':'')+'<details class="note-doc-menu"><summary aria-label="Document actions">•••</summary><div><button id="noteCopy">Copy text</button>'+(write?'<button id="noteDuplicate">Duplicate document</button>':'')+((state.member.role==="owner"||state.member.role==="coach"||selected?.author===state.member.id)&&write?'<button id="noteDelete">Delete document</button>':'')+'</div></details></div></header><article class="note-canvas"><input id="noteTitle" class="note-title" aria-label="Document title" maxlength="180" value="'+esc(noteDraft.title)+'" '+(!write?"readonly":"")+'><div id="noteBlocks"></div>'+(write?'<button class="note-new-line" id="noteAdd" title="Insert a block">＋ <span>Type / for commands</span></button>':'')+'</article></section>';
 const on=(id,fn)=>document.getElementById(id)?.addEventListener("click",fn);
 document.getElementById("noteTitle").oninput=e=>{noteDraft.title=e.target.value;document.querySelector(".note-crumb").textContent="Team pages / "+noteDraft.title;markNoteDirty()};
 document.getElementById("noteTitle").onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();noteFocus(noteDraft.blocks[0].id,true)}};
 on("noteSave",saveTeamNote);on("noteDuplicate",()=>createTeamNote(true));on("noteAdd",()=>{const b=addNoteBlock("paragraph");if(b)openNoteMenu(b,"insert",noteEditor(b.id))});
 on("noteCopy",async()=>{try{await navigator.clipboard.writeText(noteDraft.title+"\n\n"+noteDraft.blocks.map(b=>notePlain(b.html)+(b.extra?"\n"+notePlain(b.extra):"")+(b.url?"\n"+b.url:"")+(b.cells?"\n"+b.cells.map(r=>r.join("\t")).join("\n"):"")).join("\n\n"));toast("Document copied")}catch{toast("Clipboard permission denied",true)}});
 on("noteDelete",async()=>{if(noteSaving||!confirm("Delete this document?"))return;try{await request({action:"delete",id:noteId});clearTimeout(noteTimer);noteDirty=false;noteId=null;noteDraft=null;await refresh(false);renderTeamNotes();toast("Document deleted")}catch(e){toast(e.message,true)}});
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
 const write=noteWritable(),u=noteUrl(b.url),t=b.type;
 if(t==="divider")return "<hr>";
 if(t==="toc")return '<nav class="note-toc">'+noteDraft.blocks.filter(x=>/^(h[1-4]|toggleh[1-4])$/.test(x.type)).map(x=>'<button data-note-jump="'+esc(x.id)+'">'+esc(notePlain(x.html)||"Untitled heading")+'</button>').join("")+'</nav>';
 if(t==="breadcrumb")return '<div class="note-breadcrumb">Team pages / '+esc(noteDraft.title)+'</div>';
 if(t==="pageLink"||t==="synced"||t==="linkedDatabase"){
 const target=noteRecords().find(r=>r.id===b.targetPage),db=target?.data.blocks?.find(x=>x.type==="database");
 return (target?'<button class="note-page-link" data-open-note="'+esc(target.id)+'">▧ '+esc(target.data.title)+' ↗</button>':'<span class="muted">No linked document</span>')+(write?'<button class="note-quiet" data-pick-page>Change</button>':'')+(t==="synced"&&target?'<div class="note-linked-preview">'+(target.data.blocks||[]).map(x=>'<p>'+esc(notePlain(x.html))+'</p>').join("")+'</div>':t==="linkedDatabase"&&db?noteDataView(db)+noteDataTable(db,noteRowData(db),true):"");
 }
 if(["image","video","audio","fileLink","bookmark","embed","button"].includes(t)){
 let media="";if(u){const href=esc(u);if(t==="image")media='<img class="note-media" src="'+href+'" loading="lazy" alt="'+esc(notePlain(b.html)||"Linked image")+'">';else if(t==="video")media='<video class="note-media" controls preload="none" src="'+href+'"></video>';else if(t==="audio")media='<audio controls preload="none" src="'+href+'"></audio>';else media='<a class="note-link-card" target="_blank" rel="noopener noreferrer" href="'+href+'">'+esc(notePlain(b.html)||u)+' ↗</a>'}
 return media+(write?'<button class="note-quiet" data-set-url>'+ (u?"Change URL":"Add "+noteTypes[t]+" URL")+'</button>':'')+(["image","video","audio"].includes(t)?noteEdit(b,"html","Caption…"):"");
 }
 if(t==="table"){const cells=b.cells||[];return '<div class="note-table-scroll"><table class="note-table">'+cells.map((r,i)=>'<tr>'+r.map((c,j)=>'<td '+(write?'contenteditable="true" data-cell="'+i+','+j+'"':'')+'>'+esc(c)+'</td>').join("")+'</tr>').join("")+'</table></div>'+(write?'<button class="note-quiet" data-table-add="row">＋ Row</button><button class="note-quiet" data-table-add="col">＋ Column</button>':'')}
 if(t==="database"||t==="chart"||t==="form"){const entries=noteRowData(b),views=t==="chart"?noteCharts:noteViews;return noteEdit(b,"html",t==="database"?"Database name":t==="chart"?"Chart title":"Form title")+(t==="form"?"":'<select class="note-view" aria-label="Data view" '+(!write?"disabled":"")+'>'+views.map(v=>'<option '+(v===b.view?"selected":"")+'>'+v+'</option>').join("")+'</select>')+(t==="chart"?noteChart(b,entries):t==="database"?noteDataView(b,entries):"")+(t==="form"&&write?'<div class="note-form-fields"><input placeholder="Name" data-form-name><input placeholder="Notes" data-form-notes><button data-form-submit>Submit entry</button></div>':"")+noteDataTable(b,entries)}
 if(t==="columns"||t==="tabs"){const sections=b.sections||[];let active=Math.max(0,Math.min(sections.length-1,b.active||0));return (t==="tabs"?'<div class="note-tabs">'+sections.map((s,i)=>'<button data-tab="'+i+'" class="'+(i===active?"selected":"")+'">'+esc(s.title||"Tab "+(i+1))+'</button>').join("")+'</div>':'')+'<div class="note-section-grid '+(t==="tabs"?"single":"")+'">'+sections.map((s,i)=>'<div '+(t==="tabs"&&i!==active?"hidden":"")+'><input data-section-title="'+i+'" aria-label="Section title" value="'+esc(s.title)+'" '+(!write?"readonly":"")+'><div class="note-content" contenteditable="'+write+'" data-section-body="'+i+'" data-placeholder="Write here…">'+cleanNoteHtml(s.html)+'</div></div>').join("")+'</div>'}
 return null;
}
function renderNoteBlocks(){
 const el=document.getElementById("noteBlocks");if(!el||!noteDraft)return;dismissNoteMenu();noteSelection=null;let n=0;
 el.innerHTML=noteDraft.blocks.map((b,i)=>{
 n=b.type==="number"?n+1:0;const t=b.type,toggle=t.startsWith("toggle"),special=noteSpecial(b),prefix=t==="bullet"?'<span class="note-prefix">•</span>':t==="number"?'<span class="note-prefix">'+n+'.</span>':t==="check"?'<input type="checkbox" class="note-checkbox" aria-label="Complete task" '+(b.done?"checked":"")+' '+(!noteWritable()?"disabled":"")+'>':toggle?'<button class="note-fold" aria-label="Toggle details" aria-expanded="'+(!b.collapsed)+'">'+(b.collapsed?"▸":"▾")+'</button>':"";
 const color=noteColors[b.color]||"",bg=noteBackgrounds[b.bg]||"";
 return '<div class="note-row" data-note-index="'+i+'" style="--note-ink:'+color+';--note-bg:'+bg+';--indent:'+Math.min(4,Math.max(0,Number(b.indent)||0))+'"><div class="note-gutter">'+(noteWritable()?'<button data-note-insert title="Insert block" aria-label="Insert block">＋</button><button data-note-options title="Block actions" aria-label="Block actions">⠿</button>':'')+'</div><div class="note-block note-'+t+(b.done&&t==="check"?" checked":"")+(special!==null?" note-structured":"")+'">'+(special!==null?special:prefix+noteEdit(b,"html",t==="paragraph"?"Type / for commands":toggle?"Toggle title":noteTypes[t]+"…"))+'</div>'+(toggle&&!b.collapsed?'<div class="note-toggle-body">'+noteEdit(b,"extra","Write details…")+'</div>':'')+'</div>';
 }).join("");
 el.querySelectorAll(".note-row").forEach(row=>{
 const b=noteDraft.blocks[Number(row.dataset.noteIndex)],write=noteWritable(),on=(selector,fn)=>row.querySelector(selector)?.addEventListener("click",fn);
 on("[data-note-insert]",e=>openNoteMenu(b,"after",e.currentTarget));on("[data-note-options]",e=>openNoteMenu(b,"actions",e.currentTarget));
 on(".note-fold",()=>{b.collapsed=!b.collapsed;if(write)markNoteDirty();renderNoteBlocks()});
 on("[data-open-note]",()=>selectNote(b.targetPage));on("[data-pick-page]",()=>pickNotePage(b));on("[data-set-url]",()=>setNoteUrl(b));
 row.querySelectorAll("[data-note-jump]").forEach(x=>x.onclick=()=>noteEditor(x.dataset.noteJump)?.scrollIntoView({behavior:"smooth",block:"center"}));
 if(!write)return;
 row.querySelectorAll("[data-note-field]").forEach(edit=>{
 const key=edit.dataset.noteField,capture=()=>{const s=getSelection();if(s.rangeCount&&edit.contains(s.anchorNode)&&edit.contains(s.focusNode))noteSelection={edit,range:s.getRangeAt(0).cloneRange()}};
 edit.oninput=()=>{b[key]=cleanNoteHtml(edit.innerHTML);markNoteDirty();capture();if(key==="html")detectNoteSlash(b,edit)};
 edit.onkeyup=capture;edit.onmouseup=capture;edit.onfocus=capture;edit.onpaste=e=>{e.preventDefault();document.execCommand("insertText",false,e.clipboardData.getData("text/plain"))};edit.ondrop=e=>e.preventDefault();
 edit.onkeydown=e=>{if(noteMenu&&noteMenuKey(e))return;if((e.ctrlKey||e.metaKey)&&e.key==="s"){e.preventDefault();saveTeamNote();return}if(key==="extra")return;
 const i=noteDraft.blocks.indexOf(b);
 if(e.key==="Enter"&&!e.shiftKey&&!["code","mermaid","equation"].includes(b.type)){e.preventDefault();if(noteDraft.blocks.length>=250)return;const s=getSelection(),r=s.rangeCount?s.getRangeAt(0):null;if(!r||!edit.contains(r.startContainer))return;r.deleteContents();const tail=document.createRange();tail.selectNodeContents(edit);tail.setStart(r.startContainer,r.startOffset);const tmp=document.createElement("div");tmp.append(tail.extractContents());b.html=cleanNoteHtml(edit.innerHTML);const list=["bullet","number","check"].includes(b.type);if(list&&!notePlain(b.html).trim()&&!notePlain(tmp.innerHTML).trim()){b.type="paragraph";markNoteDirty();renderNoteBlocks();noteFocus(b.id);return}const next=makeNoteBlock(list?b.type:"paragraph");next.html=cleanNoteHtml(tmp.innerHTML);next.indent=b.indent;noteDraft.blocks.splice(i+1,0,next);markNoteDirty();renderNoteBlocks();noteFocus(next.id,true)}
 else if(e.key==="Backspace"&&!notePlain(edit.innerHTML).trim()&&i>0){e.preventDefault();noteDraft.blocks.splice(i,1);markNoteDirty();renderNoteBlocks();noteFocus(noteDraft.blocks[i-1].id)}
 else if(e.key==="Tab"&&["bullet","number","check"].includes(b.type)){e.preventDefault();b.indent=Math.max(0,Math.min(4,(Number(b.indent)||0)+(e.shiftKey?-1:1)));markNoteDirty();renderNoteBlocks();noteFocus(b.id)}
 };
 });
 row.querySelector(".note-checkbox")?.addEventListener("change",e=>{b.done=e.target.checked;row.querySelector(".note-block").classList.toggle("checked",b.done);markNoteDirty()});
 row.querySelectorAll("[data-cell]").forEach(x=>x.oninput=()=>{const [i,j]=x.dataset.cell.split(",").map(Number);b.cells[i][j]=x.textContent.slice(0,10000);markNoteDirty()});
 row.querySelectorAll("[data-table-add]").forEach(x=>x.onclick=()=>{if(x.dataset.tableAdd==="row"&&b.cells.length<100)b.cells.push(b.cells[0].map(()=>""));if(x.dataset.tableAdd==="col"&&b.cells[0].length<12)b.cells.forEach(r=>r.push(""));markNoteDirty();renderNoteBlocks()});
 row.querySelector(".note-view")?.addEventListener("change",e=>{b.view=e.target.value;markNoteDirty();renderNoteBlocks()});
 row.querySelectorAll("[data-entry]").forEach(x=>{x.oninput=()=>{b.entries[Number(x.dataset.entry)][x.dataset.col]=x.textContent.slice(0,10000);markNoteDirty()};x.onblur=()=>{if(b.type==="chart"||b.view!=="table")noteRefreshVisualization(row,b)}});
 on("[data-entry-add]",()=>{if(b.entries.length>=100)return;b.entries.push(noteEntry());markNoteDirty();renderNoteBlocks()});
 row.querySelectorAll("[data-entry-delete]").forEach(x=>x.onclick=()=>{b.entries.splice(Number(x.dataset.entryDelete),1);markNoteDirty();renderNoteBlocks()});
 on("[data-form-submit]",()=>{if(b.entries.length>=100)return;const name=row.querySelector("[data-form-name]").value.trim();if(!name)return;b.entries.push({...noteEntry(),name,notes:row.querySelector("[data-form-notes]").value});markNoteDirty();renderNoteBlocks()});
 row.querySelectorAll("[data-tab]").forEach(x=>x.onclick=()=>{b.active=Number(x.dataset.tab);markNoteDirty();renderNoteBlocks()});
 row.querySelectorAll("[data-section-title]").forEach(x=>x.oninput=()=>{b.sections[Number(x.dataset.sectionTitle)].title=x.value;markNoteDirty()});
 row.querySelectorAll("[data-section-body]").forEach(x=>{x.oninput=()=>{b.sections[Number(x.dataset.sectionBody)].html=cleanNoteHtml(x.innerHTML);markNoteDirty()};x.onpaste=e=>{e.preventDefault();document.execCommand("insertText",false,e.clipboardData.getData("text/plain"))}});
 });
}
function noteRefreshVisualization(row,b){const old=row.querySelector(".note-bars,.note-donut,.note-line-chart,.note-chart-number,.note-data-grid,.note-data-gallery,.note-data-feed,.note-data-list");if(!old)return;const div=document.createElement("div");div.innerHTML=b.type==="chart"?noteChart(b,noteRowData(b)):noteDataView(b);if(div.firstElementChild){const legend=row.querySelector(".note-chart-legend");if(legend)legend.remove();old.replaceWith(...div.childNodes)}}
function noteEntry(){return {name:"",status:"",date:"",value:"",notes:"",location:""}}
function setNoteUrl(b){const value=prompt("HTTP(S) URL",b.url||"");if(value===null)return;const u=noteUrl(value);if(!u){toast("Enter a valid HTTP or HTTPS URL",true);return}b.url=u;markNoteDirty();renderNoteBlocks()}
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
 if(range&&range.startContainer.isConnected){range.deleteContents();const ed=noteEditor(original.id);if(ed)original.html=cleanNoteHtml(ed.innerHTML)}
 dismissNoteMenu();let b=original;
 if(c.type==="moveUp"||c.type==="moveDown"){const j=index+(c.type==="moveUp"?-1:1);if(j>=0&&j<noteDraft.blocks.length)[noteDraft.blocks[index],noteDraft.blocks[j]]=[noteDraft.blocks[j],noteDraft.blocks[index]];markNoteDirty();renderNoteBlocks();noteFocus(b.id);return}
 if(c.type==="delete"||c.type==="duplicate"){if(c.type==="delete")noteDraft.blocks.splice(index,1);else if(noteDraft.blocks.length<250)noteDraft.blocks.splice(index+1,0,{...structuredClone(b),id:crypto.randomUUID()});if(!noteDraft.blocks.length)noteDraft.blocks.push(makeNoteBlock());markNoteDirty();renderNoteBlocks();return}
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
