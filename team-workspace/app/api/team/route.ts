import { env } from "cloudflare:workers";
import { getTeamMember, usernameOf, validUsername, validPassword, credentials, sameOrigin, audit } from "../../../lib/team-auth";
export const dynamic = "force-dynamic";
const kinds = ["strategy","teamnote","utility","practice","review","announcement"];
const noteBlockTypes=["paragraph","h1","h2","h3","h4","bullet","number","check","quote","callout","code","divider","toggle","toggleh1","toggleh2","toggleh3","toggleh4","pageLink","table","image","video","audio","fileLink","bookmark","embed","database","chart","toc","equation","button","breadcrumb","tabs","columns","mermaid","synced","linkedDatabase","form"];
const validNote=(d:any)=>Array.isArray(d.blocks)&&d.blocks.length<=250&&d.blocks.every((b:any)=>b&&typeof b.id==="string"&&b.id.length<=64&&noteBlockTypes.includes(b.type)&&typeof b.html==="string"&&b.html.length<=100000&&(b.done===undefined||typeof b.done==="boolean")&&(b.imageId===undefined||noteImageId(b.imageId))&&(b.cells===undefined||(Array.isArray(b.cells)&&b.cells.length<=100&&b.cells.every((r:any)=>Array.isArray(r)&&r.length<=12&&r.every((c:any)=>typeof c==="string"&&c.length<=10000))))&&(b.entries===undefined||(Array.isArray(b.entries)&&b.entries.length<=100&&b.entries.every((e:any)=>e&&typeof e==="object"&&["name","status","date","value","notes","location"].every(k=>typeof e[k]==="string"&&e[k].length<=10000))))&&(b.sections===undefined||(Array.isArray(b.sections)&&b.sections.length<=5&&b.sections.every((x:any)=>x&&typeof x.title==="string"&&typeof x.html==="string"&&x.html.length<=100000))))&&new TextEncoder().encode(JSON.stringify(d)).length<=600000;
const noteImageId=(id:any)=>typeof id==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
const roles = ["coach","player","substitute"];
const mapKeys = ["de_mirage","de_inferno","de_dust2","de_nuke","de_overpass","de_anubis","de_ancient","de_vertigo","de_train","de_cache"];
const validBoard=(b:any,map:string)=>b && b.v===1 && Array.isArray(b.elements) && b.map===map && JSON.stringify(b).length<=750000;
const json=(data:unknown,status=200)=>Response.json(data,{status,headers:{"Cache-Control":"no-store"}});
const defaultRoster=[["bonk","bonk","orange","bonkhub",0],["packy","Packy","purple","Packy",1],["grim","Grim","green","Grimm-_",2],["akuryo","Akuryo","yellow","4kuryo",3],["sponce","Sponce","blue","5ponce",4]];
const rosterColors=["blue","orange","purple","green","yellow","pink","cyan","red","white"];
async function loadRoster(){
  const db=env.DB!;
  const existing=(await db.prepare("SELECT * FROM roster_players ORDER BY position").all()).results;
  if(defaultRoster.every(p=>existing.some((r:any)=>r.id===p[0]&&r.palette_revision===1)))return existing;
  // One-time palette update for existing rosters. Temporary unique colors allow swapping
  // every player's assignment without violating the unique color index. D1 batch is atomic.
  await db.batch([
    db.prepare("UPDATE roster_players SET color='__palette_swap_' || id WHERE palette_revision=0 AND id IN ('bonk','packy','grim','akuryo','sponce')"),
    ...defaultRoster.map(p=>db.prepare("UPDATE roster_players SET color=?, palette_revision=1 WHERE id=? AND palette_revision=0").bind(p[2],p[0])),
    ...defaultRoster.map(p=>db.prepare("INSERT OR IGNORE INTO roster_players (id,name,color,faceit_name,position,palette_revision) VALUES (?,?,?,?,?,1)").bind(...p)),
  ]);
  return (await db.prepare("SELECT * FROM roster_players ORDER BY position").all()).results;
}
const strategyStages=["For Review","Ready to Test","Match Ready"];
const strategyStage=(s:any)=>strategyStages.includes(s)?s:strategyStages[0];
function unpack(row:any){const data=JSON.parse(row.data);if(row.kind==="strategy")data.status=strategyStage(data.status);return {...row,data}}
export async function GET(request:Request){
  try{
    const member=await getTeamMember(request);if(!member)return json({error:"Sign in to access the workspace."},401);if(member.must_change)return json({error:"Change your temporary password first."},403);
    const db=env.DB!, url=new URL(request.url), id=url.searchParams.get("id");
    if(url.searchParams.has("image")){
      const imageId=url.searchParams.get("image");if(!noteImageId(imageId))return json({error:"Image not found"},404);
      const image=await db.prepare("SELECT content_type,encoded FROM note_images WHERE id=?").bind(imageId).first<any>();
      if(!image)return json({error:"Image not found"},404);
      const bytes=Uint8Array.from(atob(image.encoded),c=>c.charCodeAt(0));
      return new Response(bytes,{headers:{"Content-Type":image.content_type,"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff","Cross-Origin-Resource-Policy":"same-origin"}});
    }
    const roster=await loadRoster();
    if(url.searchParams.has("roster"))return json({member,roster});
    if(id){const row=await db.prepare("SELECT * FROM records WHERE id=?").bind(id).first();if(!row||row.kind==="match")return json({error:"Entry not found"},404);return json({member,record:unpack(row),roster});}
    const [rows,users,notes]=await db.batch([db.prepare("SELECT * FROM records WHERE kind!='match' ORDER BY updated DESC"),db.prepare("SELECT id,name,role,joined FROM members ORDER BY joined"),db.prepare("SELECT * FROM comments WHERE record_id IN (SELECT id FROM records WHERE kind!='match') ORDER BY created")]);
    const access=member.role==="owner"?{ownerAccount:await db.prepare("SELECT username FROM accounts WHERE id=? AND role='owner'").bind(member.id).first(),accounts:(await db.prepare("SELECT id,username,name,role,status,must_change,created,last_login FROM accounts WHERE role!='owner' ORDER BY created").all()).results,audit:(await db.prepare("SELECT target,action,created FROM account_audit ORDER BY created DESC LIMIT 40").all()).results}:undefined;
    return json({member,records:rows.results.map(unpack),members:users.results,comments:notes.results,roster,access});
  }catch(e){console.error(e);return json({error:"Unable to load the team workspace."},500)}
}
function validData(d:any){return d && typeof d==="object" && typeof d.title==="string" && d.title.trim().length>0 && d.title.length<201 && JSON.stringify(d).length<=900000}
export async function POST(request:Request){
  try{
    // Browser cross-site form submissions are rejected; all writes require Sites identity.
    if(!sameOrigin(request))return json({error:"Invalid origin"},403);
    const member=await getTeamMember(request);if(!member)return json({error:"Sign in required"},401);if(member.must_change)return json({error:"Change your temporary password first."},403);
    const db=env.DB!, body=await request.json() as any;
    const admin=member.role==="owner"||member.role==="coach";
    if(body.action==="noteImageUpload"){
      if(member.role==="substitute")return json({error:"Substitutes have read-only access."},403);
      const mime=body.mime,data=body.base64;
      // Only raster screenshots, with a bounded payload and signature check.
      if(!["image/png","image/jpeg","image/webp"].includes(mime)||typeof data!=="string"||!data.length||data.length>1000000||! /^[A-Za-z0-9+/]+={0,2}$/.test(data)||data.length%4)return json({error:"Invalid image or image too large"},400);
      if(!noteImageId(body.noteId)||!await db.prepare("SELECT id FROM records WHERE id=? AND kind='teamnote'").bind(body.noteId).first())return json({error:"Document not found"},404);
      let bytes:string;try{bytes=atob(data)}catch{return json({error:"Invalid image"},400)}
      const signature=mime==="image/png"?bytes.startsWith("\x89PNG\r\n\x1a\n"):mime==="image/jpeg"?bytes.startsWith("\xff\xd8\xff"):bytes.startsWith("RIFF")&&bytes.slice(8,12)==="WEBP";
      if(!signature||bytes.length<16||bytes.length>750000)return json({error:"Invalid image or image too large"},400);
      const id=crypto.randomUUID();
      await db.prepare("INSERT INTO note_images (id,content_type,encoded,created_by,created) VALUES (?,?,?,?,?)").bind(id,mime,data,member.id,Date.now()).run();
      return json({ok:true,id},201);
    }
    if(body.action==="noteOrder"){
      if(member.role!=="owner")return json({error:"Owner access required"},403);
      const ids=body.ids;
      if(!Array.isArray(ids)||ids.length>2000||ids.some((id:any)=>typeof id!=="string"||id.length>64)||new Set(ids).size!==ids.length)return json({error:"Invalid document order"},400);
      const rows=(await db.prepare("SELECT id FROM records WHERE kind='teamnote'").all()).results;
      if(rows.length!==ids.length||rows.some((r:any)=>!ids.includes(r.id)))return json({error:"Document list changed. Refresh and try again."},409);
      const order=JSON.stringify(ids);
      // Keep document content, edit versions, and update timestamps untouched.
      await db.prepare("UPDATE records SET note_position=(SELECT CAST(key AS INTEGER) FROM json_each(?) WHERE value=records.id) WHERE kind='teamnote' AND id IN (SELECT value FROM json_each(?))").bind(order,order).run();
      return json({ok:true});
    }
    if(body.action==="rosterColor"){
      if(member.role!=="owner")return json({error:"Owner access required"},403);
      const roster=await loadRoster();
      const player=roster.find((p:any)=>p.id===body.id) as any;
      if(!player||!rosterColors.includes(body.color))return json({error:"Invalid roster player or color"},400);
      if(player.color===body.color)return json({ok:true,roster});
      const other=roster.find((p:any)=>p.id!==player.id&&p.color===body.color) as any;
      try{
        if(other){
          // Swap in one atomic batch; guard against another owner tab changing the palette.
          const temporary="__swap_"+crypto.randomUUID();
          await db.batch([
            db.prepare("UPDATE roster_players SET color=? WHERE id=? AND color=? AND EXISTS (SELECT 1 FROM roster_players WHERE id=? AND color=?)").bind(temporary,player.id,player.color,other.id,other.color),
            db.prepare("UPDATE roster_players SET color=? WHERE id=? AND color=? AND EXISTS (SELECT 1 FROM roster_players WHERE id=? AND color=?)").bind(player.color,other.id,other.color,player.id,temporary),
            db.prepare("UPDATE roster_players SET color=? WHERE id=? AND color=?").bind(other.color,player.id,temporary)
          ]);
        }else{
          await db.prepare("UPDATE roster_players SET color=? WHERE id=? AND color=?").bind(body.color,player.id,player.color).run();
        }
      }catch{return json({error:"The roster changed in another tab. Try again."},409);}
      const updated=await loadRoster();
      if(!updated.some((p:any)=>p.id===player.id&&p.color===body.color)||(other&&!updated.some((p:any)=>p.id===other.id&&p.color===player.color)))return json({error:"The roster changed in another tab. Try again."},409);
      return json({ok:true,roster:updated,swappedWith:other?.name||null});
    }
    if(["accountCreate","accountEdit","accountReset","accountStatus","accountDelete"].includes(body.action)){
      if(member.role!=="owner")return json({error:"Owner access required"},403);
      const now=Date.now(), username=usernameOf(body.username), name=String(body.name||"").trim().slice(0,80);
      if(body.action==="accountCreate"){
        if(!validUsername(username)||!name||!roles.includes(body.role)||!validPassword(body.password))return json({error:"Use a unique 3–32 character username, name, role, and temporary password of 12–128 characters."},400);
        if(await db.prepare("SELECT id FROM accounts WHERE username=?").bind(username).first())return json({error:"Username already taken."},409);
        const id=crypto.randomUUID(),c=await credentials(body.password);
        await db.batch([db.prepare("INSERT INTO accounts (id,username,name,role,password_hash,salt,status,must_change,created,updated) VALUES (?,?,?,?,?,?,'active',1,?,?)").bind(id,username,name,body.role,c.hash,c.salt,now,now),db.prepare("INSERT INTO members (id,name,email,role,joined) VALUES (?,?, '',?,?)").bind(id,name,body.role,now),await audit(member.id,username,"Account created")]);
        return json({ok:true},201);
      }
      const a=await db.prepare("SELECT * FROM accounts WHERE id=?").bind(String(body.id||"")).first<any>();
      if(!a||a.role==="owner")return json({error:"Account not found or protected."},404);
      if(body.action==="accountEdit"){
        if(!validUsername(username)||!name||!roles.includes(body.role))return json({error:"Invalid username, name, or role."},400);
        if(await db.prepare("SELECT id FROM accounts WHERE username=? AND id!=?").bind(username,a.id).first())return json({error:"Username already taken."},409);
        await db.batch([db.prepare("UPDATE accounts SET username=?,name=?,role=?,updated=? WHERE id=?").bind(username,name,body.role,now,a.id),db.prepare("UPDATE members SET name=?,role=? WHERE id=?").bind(name,body.role,a.id),db.prepare("DELETE FROM sessions WHERE account_id=?").bind(a.id),await audit(member.id,username,"Account updated; sessions revoked")]);
      }else if(body.action==="accountReset"){
        if(!validPassword(body.password))return json({error:"Temporary password must be 12–128 characters."},400);
        const c=await credentials(body.password);
        await db.batch([db.prepare("UPDATE accounts SET password_hash=?,salt=?,must_change=1,updated=? WHERE id=?").bind(c.hash,c.salt,now,a.id),db.prepare("DELETE FROM sessions WHERE account_id=?").bind(a.id),await audit(member.id,a.username,"Password reset; sessions revoked")]);
      }else if(body.action==="accountStatus"){
        if(!["active","suspended"].includes(body.status))return json({error:"Invalid status."},400);
        await db.batch([db.prepare("UPDATE accounts SET status=?,updated=? WHERE id=?").bind(body.status,now,a.id),db.prepare("DELETE FROM sessions WHERE account_id=?").bind(a.id),await audit(member.id,a.username,body.status==="active"?"Account restored":"Account suspended")]);
      }else{
        await db.batch([db.prepare("DELETE FROM sessions WHERE account_id=?").bind(a.id),db.prepare("DELETE FROM accounts WHERE id=?").bind(a.id),db.prepare("UPDATE members SET role='deleted' WHERE id=?").bind(a.id),await audit(member.id,a.username,"Account deleted")]);
      }
      return json({ok:true});
    }
    if(body.action==="profile"){
      const name=String(body.name||"").trim().slice(0,80);if(!name)return json({error:"Enter a display name"},400);
      await db.batch([db.prepare("UPDATE members SET name=? WHERE id=?").bind(name,member.id),db.prepare("UPDATE accounts SET name=? WHERE id=?").bind(name,member.id)]);return json({ok:true});
    }
    if(member.role==="substitute")return json({error:"Substitutes have read-only access."},403);
    if(body.action==="comment"){
      const content=String(body.body||"").trim();if(!content||content.length>4000)return json({error:"Enter a comment (max 4000 characters)"},400);
      if(!await db.prepare("SELECT id FROM records WHERE id=? AND kind!='match'").bind(body.id).first())return json({error:"Entry not found"},404);
      await db.prepare("INSERT INTO comments (id,record_id,author,body,created) VALUES (?,?,?,?,?)").bind(crypto.randomUUID(),body.id,member.id,content,Date.now()).run();return json({ok:true});
    }
    if(body.action==="create"){
      if(!kinds.includes(body.kind)||!validData(body.data)||(body.kind==="teamnote"&&!validNote(body.data)))return json({error:"Invalid entry"},400);
      if(["strategy","utility"].includes(body.kind)&&(!mapKeys.includes(body.data.map)||!["T","CT"].includes(body.data.side)))return json({error:"Choose a valid map and side"},400);
      if(body.kind==="strategy"&&body.data.board&&!validBoard(body.data.board,body.data.map))return json({error:"Invalid or mismatched board"},400);
      if(!admin&&["announcement"].includes(body.kind))return json({error:"Coach or owner access required"},403);
      const data={...body.data};if(body.kind==="strategy")data.status="For Review";
      const id=crypto.randomUUID(),now=Date.now();
      await db.prepare("INSERT INTO records (id,kind,data,author,updated_by,created,updated,version) VALUES (?,?,?,?,?,?,?,1)").bind(id,body.kind,JSON.stringify(data),member.id,member.id,now,now).run();return json({ok:true,id,version:1,status:data.status},201);
    }
    const row=await db.prepare("SELECT * FROM records WHERE id=?").bind(String(body.id||"")).first<any>();
    if(!row||row.kind==="match")return json({error:"Entry not found"},404);
    if(body.action==="delete"){
      if(!admin&&row.author!==member.id)return json({error:"Only the author or staff can delete this entry"},403);
      await db.batch([db.prepare("DELETE FROM comments WHERE record_id=?").bind(row.id),db.prepare("DELETE FROM records WHERE id=?").bind(row.id)]);return json({ok:true});
    }
    if(!["update","board","strategyStatus"].includes(body.action))return json({error:"Unknown action"},400);
    if(!admin&&["announcement"].includes(row.kind))return json({error:"Coach or owner access required"},403);
    if(row.version!==body.version)return json({error:"Someone updated this entry. Reload before editing to avoid overwriting their changes."},409);
    let data:any=JSON.parse(row.data);
    if(body.action==="strategyStatus"){
      if(row.kind!=="strategy")return json({error:"Not a strategy"},400);
      if(!admin)return json({error:"Only coaches or the owner can move strategies between stages."},403);
      const before=strategyStage(data.status),next=body.status;
      if(!strategyStages.includes(next)||before===next||(before==="For Review"&&next==="Match Ready"))return json({error:"Invalid stage transition"},400);
      data={...data,status:next};
    }else if(body.action==="board"){
      if(row.kind!=="strategy"||!validBoard(body.board,data.map))return json({error:"Invalid board data"},400);
      data={...data,board:body.board};
      data.status=admin?strategyStage(data.status):"For Review";
    }else{
      if(!validData(body.data)||(row.kind==="teamnote"&&!validNote(body.data)))return json({error:"Invalid entry"},400);
      const before=data;data={...body.data,board:before.board};
      if(["strategy","utility"].includes(row.kind)&&(!mapKeys.includes(data.map)||!["T","CT"].includes(data.side)))return json({error:"Choose a valid map and side"},400);
      if(row.kind==="strategy"&&before.board&&before.map!==data.map)return json({error:"This entry has a saved board. Duplicate it or create a fresh strategy for a different map."},400);
      if(row.kind==="strategy")data.status=admin?strategyStage(before.status):"For Review";
    }
    if(!validData(data))return json({error:"Entry too large"},400);
    const result=await db.prepare("UPDATE records SET data=?,updated_by=?,updated=?,version=version+1 WHERE id=? AND version=?").bind(JSON.stringify(data),member.id,Date.now(),row.id,row.version).run();
    if(!result.meta.changes)return json({error:"Entry was updated elsewhere. Reload first."},409);
    return json({ok:true,id:row.id,version:row.version+1,status:data.status});
  }catch(e){console.error(e);return json({error:"Unable to save. Please try again."},500)}
}
