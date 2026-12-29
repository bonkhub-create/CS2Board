"use strict";
// Team documents share the existing records API and optimistic version checks.
const noteTypes={paragraph:"Text",h1:"Heading 1",h2:"Heading 2",h3:"Heading 3",bullet:"Bulleted list",number:"Numbered list",check:"Checklist",quote:"Quote",callout:"Callout",code:"Code",divider:"Divider"};
let noteId=null,noteVersion=0,noteDraft=null,noteDirty=false,noteSaving=false,noteTimer=null,noteSearch="",noteConflict=false,noteSelection=null,noteEpoch=0;
const noteWritable=()=>state.member&&state.member.role!=="substitute";
const noteRecords=()=>state.records.filter(r=>r.kind==="teamnote").sort((a,b)=>b.updated-a.updated);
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
 noteId=row.id;noteVersion=row.version;noteDraft={title:row.data.title,blocks:Array.isArray(row.data.blocks)?row.data.blocks.map(b=>({id:b.id,type:noteTypes[b.type]?b.type:"paragraph",html:cleanNoteHtml(b.html),done:!!b.done})):[]};
 noteDirty=false;noteConflict=false;noteSelection=null;renderTeamNotes();
}
function leaveTeamNotes(){
 if(noteSaving){toast("Wait for the current save to finish.",true);return false;}
 if(noteDirty&&!confirm("You have unsaved team page changes. Discard them?"))return false;
 clearTimeout(noteTimer);noteId=null;noteDraft=null;noteDirty=false;noteConflict=false;noteSelection=null;return true;
}
function noteStatus(msg){const el=document.getElementById("noteStatus");if(el)el.textContent=msg;}
function markNoteDirty(){if(!noteWritable()||!noteDraft)return;noteDirty=true;noteEpoch++;noteStatus(noteConflict?"Conflict — copy or reload before editing again":"Unsaved changes");clearTimeout(noteTimer);if(!noteConflict)noteTimer=setTimeout(()=>saveTeamNote(),850)}
async function saveTeamNote(){
 if(!noteWritable()||!noteDraft||!noteId||!noteDirty||noteSaving||noteConflict)return;
 clearTimeout(noteTimer);const id=noteId,version=noteVersion,epoch=noteEpoch;
 const payload={title:noteDraft.title.trim(),blocks:noteDraft.blocks.map(b=>({...b,html:cleanNoteHtml(b.html)}))};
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
 const data=copy&&noteDraft?{title:(noteDraft.title+" (copy)").slice(0,180),blocks:noteDraft.blocks.map(b=>({...b,id:crypto.randomUUID()}))}:{title:"Untitled page",blocks:[makeNoteBlock()]};
 if(!leaveTeamNotes())return;
 try{const result=await request({action:"create",kind:"teamnote",data});await refresh(false);selectNote(result.id);document.getElementById("noteTitle")?.focus();document.getElementById("noteTitle")?.select();toast("Page created");}catch(e){toast(e.message,true)}
}
function updateNoteList(){
 const list=document.getElementById("notePageList");if(!list)return;
 const q=noteSearch.trim().toLowerCase(),rows=noteRecords().filter(r=>!q||r.data.title.toLowerCase().includes(q)||(r.data.blocks||[]).some(b=>notePlain(b.html).toLowerCase().includes(q)));
 list.innerHTML=rows.length?rows.map(r=>'<button class="note-page '+(r.id===noteId?"selected":"")+'" data-note-id="'+esc(r.id)+'"><span>▧</span><span>'+esc(r.data.title)+'</span></button>').join(""):'<p class="muted">No pages found.</p>';
 list.querySelectorAll("[data-note-id]").forEach(b=>b.onclick=()=>selectNote(b.dataset.noteId));
}
function renderTeamNotes(){
 const row=noteRecords().find(r=>r.id===noteId);
 if(!row&&!noteDirty){noteId=null;noteDraft=null;noteVersion=0;}
 if(!noteDraft&&noteRecords().length){const r=noteRecords()[0];noteId=r.id;noteVersion=r.version;noteDraft={title:r.data.title,blocks:(r.data.blocks||[]).map(b=>({...b,html:cleanNoteHtml(b.html)}))};}
 const allowed=noteWritable(),selected=noteRecords().find(r=>r.id===noteId);
 document.getElementById("content").innerHTML='<div class="notes-shell"><aside class="notes-pages panel"><div class="notes-pages-head"><h2>Team pages</h2>'+(allowed?'<button id="noteNew" class="button primary" title="New page" aria-label="New page">＋</button>':'')+'</div><input id="noteSearch" aria-label="Search pages" placeholder="Search pages…" value="'+esc(noteSearch)+'"><div id="notePageList"></div></aside><section class="notes-document panel">'+(noteDraft?'<div class="note-top"><span class="muted">Shared with team</span><div class="note-actions"><span id="noteStatus" role="status">'+(noteDirty?"Unsaved changes":"Saved")+'</span>'+(allowed?'<button id="noteSave" class="button ghost">Save</button><button id="noteDuplicate" class="button ghost">Duplicate</button>':'')+'<button id="noteCopy" class="button ghost">Copy text</button>'+((state.member.role==="owner"||state.member.role==="coach"||selected?.author===state.member.id)&&allowed?'<button id="noteDelete" class="button danger">Delete</button>':'')+'</div></div><input id="noteTitle" class="note-title" aria-label="Page title" maxlength="180" value="'+esc(noteDraft.title)+'" '+(!allowed?"readonly":"")+'><div class="note-meta muted">'+(selected?'Updated '+esc(dtLabel(selected.updated))+' · '+esc(memberName(selected.updated_by)):"")+'</div>'+(allowed?'<div class="note-format" role="toolbar" aria-label="Text formatting"><button type="button" data-note-format="bold" title="Bold"><b>B</b></button><button type="button" data-note-format="italic" title="Italic"><i>I</i></button><button type="button" data-note-format="underline" title="Underline"><u>U</u></button><button type="button" data-note-format="strikeThrough" title="Strikethrough"><s>S</s></button><button type="button" data-note-format="createLink" title="Insert link">↗ Link</button><button type="button" data-note-format="removeFormat" title="Clear formatting">Clear</button></div>':'')+'<div id="noteBlocks"></div>'+(allowed?'<div class="note-add"><select id="noteType" aria-label="New block type">'+Object.entries(noteTypes).map(([k,v])=>'<option value="'+k+'">'+v+'</option>').join("")+'</select><button id="noteAdd" class="button ghost">＋ Add block</button></div>':''):'<div class="empty"><h2>No team pages yet</h2><p>'+ (allowed?'Create a page for protocols, team notes, and anything else you want to share.':'Team pages will appear here when a teammate creates one.')+'</p>'+(allowed?'<button id="noteFirst" class="button primary">＋ Create page</button>':'')+'</div>')+'</section></div>';
 updateNoteList();
 const on=(id,fn)=>{const el=document.getElementById(id);if(el)el.onclick=fn};
 on("noteNew",()=>createTeamNote());on("noteFirst",()=>createTeamNote());on("noteSave",()=>saveTeamNote());on("noteDuplicate",()=>createTeamNote(true));
 document.getElementById("noteSearch").oninput=e=>{noteSearch=e.target.value;updateNoteList()};
 if(!noteDraft)return;
 document.getElementById("noteTitle").oninput=e=>{noteDraft.title=e.target.value;markNoteDirty()};
 on("noteCopy",async()=>{try{const content=noteDraft.title+"\n\n"+noteDraft.blocks.map(b=>({h1:"# ",h2:"## ",h3:"### ",bullet:"- ",number:"1. ",check:b.done?"- [x] ":"- [ ] ",quote:"> ",divider:"---"}[b.type]||"")+notePlain(b.html)).join("\n\n");await navigator.clipboard.writeText(content);toast("Page copied");}catch{toast("Clipboard permission denied",true)}});
 on("noteDelete",async()=>{if(noteSaving||!confirm("Delete this team page?"))return;try{await request({action:"delete",id:noteId});clearTimeout(noteTimer);noteDirty=false;noteId=null;noteDraft=null;await refresh(false);renderTeamNotes();toast("Page deleted")}catch(e){toast(e.message,true)}});
 on("noteAdd",()=>addNoteBlock(document.getElementById("noteType").value));
 document.querySelectorAll("[data-note-format]").forEach(btn=>{btn.onmousedown=e=>e.preventDefault();btn.onclick=()=>formatNote(btn.dataset.noteFormat)});
 renderNoteBlocks();
}
function addNoteBlock(type,at=noteDraft.blocks.length){
 if(!noteWritable()||noteDraft.blocks.length>=250){toast("Page block limit reached",true);return;}
 const b=makeNoteBlock(type);noteDraft.blocks.splice(at,0,b);markNoteDirty();renderNoteBlocks();document.querySelector('[data-note-content="'+b.id+'"]')?.focus();
}
function renderNoteBlocks(){
 const el=document.getElementById("noteBlocks");if(!el||!noteDraft)return;noteSelection=null;
 const allowed=noteWritable();let numbered=0;
 el.innerHTML=noteDraft.blocks.map((b,i)=>{
  numbered=b.type==="number"?numbered+1:0;
  const prefix=b.type==="bullet"?'<span class="note-prefix">•</span>':b.type==="number"?'<span class="note-prefix">'+numbered+'.</span>':b.type==="check"?'<input type="checkbox" class="note-checkbox" aria-label="Complete checklist item" '+(b.done?"checked":"")+' '+(!allowed?"disabled":"")+'>':"";
  return '<div class="note-row" data-note-index="'+i+'">'+(allowed?'<div class="note-block-tools"><select aria-label="Block type" class="note-block-type">'+Object.entries(noteTypes).map(([k,v])=>'<option value="'+k+'" '+(k===b.type?"selected":"")+'>'+v+'</option>').join("")+'</select><button title="Move up" aria-label="Move block up" data-note-move="-1" '+(i===0?"disabled":"")+'>↑</button><button title="Move down" aria-label="Move block down" data-note-move="1" '+(i===noteDraft.blocks.length-1?"disabled":"")+'>↓</button><button title="Duplicate block" aria-label="Duplicate block" data-note-clone>⧉</button><button title="Delete block" aria-label="Delete block" data-note-remove>×</button></div>':'')+'<div class="note-block note-'+b.type+(b.done&&b.type==="check"?" checked":"")+'">'+prefix+(b.type==="divider"?'<hr>':'<div role="textbox" aria-label="'+esc(noteTypes[b.type])+' block" aria-multiline="true" class="note-content" data-note-content="'+esc(b.id)+'" data-placeholder="'+esc(noteTypes[b.type])+'…" contenteditable="'+(allowed?(b.type==="code"?"plaintext-only":"true"):"false")+'">'+cleanNoteHtml(b.html)+'</div>')+'</div></div>'
 }).join("");
 if(!allowed)return;
 el.querySelectorAll(".note-row").forEach(row=>{
  const i=Number(row.dataset.noteIndex),b=noteDraft.blocks[i],edit=row.querySelector(".note-content");
  if(edit){const capture=()=>{const sel=getSelection();if(sel.rangeCount&&edit.contains(sel.anchorNode)&&edit.contains(sel.focusNode))noteSelection={edit,range:sel.getRangeAt(0).cloneRange()}};
   edit.addEventListener("input",()=>{b.html=cleanNoteHtml(edit.innerHTML);markNoteDirty();capture()});edit.addEventListener("mouseup",capture);edit.addEventListener("keyup",capture);edit.addEventListener("focus",capture);
   edit.addEventListener("paste",e=>{e.preventDefault();document.execCommand("insertText",false,e.clipboardData.getData("text/plain"))});edit.addEventListener("drop",e=>e.preventDefault());
   edit.addEventListener("keydown",e=>{if((e.ctrlKey||e.metaKey)&&e.key==="s"){e.preventDefault();saveTeamNote()}else if(e.key==="Enter"&&!e.shiftKey&&["bullet","number","check"].includes(b.type)){e.preventDefault();addNoteBlock(b.type,i+1)}});
  }
  row.querySelector(".note-checkbox")?.addEventListener("change",e=>{b.done=e.target.checked;row.querySelector(".note-block").classList.toggle("checked",b.done);markNoteDirty()});
  row.querySelector(".note-block-type").onchange=e=>{b.type=e.target.value;markNoteDirty();renderNoteBlocks()};
  row.querySelectorAll("[data-note-move]").forEach(btn=>btn.onclick=()=>{const to=i+Number(btn.dataset.noteMove);if(to<0||to>=noteDraft.blocks.length)return;[noteDraft.blocks[i],noteDraft.blocks[to]]=[noteDraft.blocks[to],noteDraft.blocks[i]];markNoteDirty();renderNoteBlocks()});
  row.querySelector("[data-note-clone]").onclick=()=>{if(noteDraft.blocks.length>=250)return;noteDraft.blocks.splice(i+1,0,{...b,id:crypto.randomUUID()});markNoteDirty();renderNoteBlocks()};
  row.querySelector("[data-note-remove]").onclick=()=>{noteDraft.blocks.splice(i,1);markNoteDirty();renderNoteBlocks()};
 });
}
function formatNote(command){
 if(!noteSelection?.edit.isConnected||!noteWritable())return;
 let value=null;if(command==="createLink"){value=prompt("Link URL (https://…)");if(!value)return;try{if(!["https:","http:"].includes(new URL(value).protocol))throw Error()}catch{toast("Use a valid HTTP or HTTPS URL",true);return;}}
 const edit=noteSelection.edit;edit.focus();const sel=getSelection();sel.removeAllRanges();sel.addRange(noteSelection.range);document.execCommand(command,false,value);edit.dispatchEvent(new Event("input",{bubbles:true}));
}
window.addEventListener("beforeunload",e=>{if(noteDirty||noteSaving){e.preventDefault();e.returnValue="";}});
