import { env } from "cloudflare:workers";
const encoder=new TextEncoder();
const hex=(b:ArrayBuffer|Uint8Array)=>Array.from(b instanceof Uint8Array?b:new Uint8Array(b),x=>x.toString(16).padStart(2,"0")).join("");
const randomHex=(n:number)=>hex(crypto.getRandomValues(new Uint8Array(n)));
const unhex=(s:string)=>Uint8Array.from(s.match(/../g)||[],x=>parseInt(x,16));
export const usernameOf=(v:unknown)=>String(v||"").trim().toLowerCase();
export const validUsername=(v:string)=>/^[a-z0-9][a-z0-9_.-]{2,31}$/.test(v)&&v!=="owner"&&v!=="admin";
export const validPassword=(p:unknown):p is string=>typeof p==="string"&&p.length>=12&&p.length<=128;
export const roles=["coach","player","substitute"];
const cookieName="__Host-stratboard";
const sessionMs=7*24*60*60*1000;
export async function hashPassword(p:string,salt:string) {
 const key=await crypto.subtle.importKey("raw",encoder.encode(p),"PBKDF2",false,["deriveBits"]);
 return hex(await crypto.subtle.deriveBits({name:"PBKDF2",hash:"SHA-256",salt:unhex(salt),iterations:100000},key,256));
}
export async function credentials(p:string){const salt=randomHex(24);return {salt,hash:await hashPassword(p,salt)}}
export function safeEqual(a:string,b:string){let x=a.length^b.length;for(let i=0;i<a.length;i++)x|=a.charCodeAt(i)^(b.charCodeAt(i)||0);return x===0}
const digest=async(t:string)=>hex(await crypto.subtle.digest("SHA-256",encoder.encode(t)));
const cookie=(token:string,age:number)=>`${cookieName}=${token}; Path=/; Max-Age=${age}; Secure; HttpOnly; SameSite=Strict`;
export const clearedCookie=()=>cookie("",0);
export const json=(data:unknown,status=200,sessionCookie?:string)=>Response.json(data,{status,headers:{"Cache-Control":"no-store",...(sessionCookie?{"Set-Cookie":sessionCookie}:{})}});
export const sameOrigin=(r:Request)=>r.headers.get("origin")===new URL(r.url).origin;
export async function sessionHash(request:Request){
 const token=request.headers.get("cookie")?.split(";").map(x=>x.trim()).find(x=>x.startsWith(cookieName+"="))?.slice(cookieName.length+1);
 return token&&/^[a-f0-9]{64}$/.test(token)?digest(token):null;
}
// The hosting secret contains only the generated password verifier and recovery-code hash.
// The durable singleton prevents the bootstrap from ever restoring the original credentials.
export async function ensureOwner(){
 const db=env.DB!;
 if(await db.prepare("SELECT id FROM owner_recovery WHERE id='owner'").first())return;
 const cfg=JSON.parse(env.STRATBOARD_OWNER_BOOTSTRAP||"null");
 if(!cfg||cfg.username!=="bonk"||!/^([a-f0-9]{48})$/.test(cfg.salt)||!/^([a-f0-9]{64})$/.test(cfg.hash)||!/^([a-f0-9]{64})$/.test(cfg.recoveryHash))throw new Error("Owner bootstrap missing or invalid");
 const legacy=await db.prepare("SELECT id,name FROM accounts WHERE role='owner' LIMIT 1").first<any>()||await db.prepare("SELECT id,name FROM members WHERE lower(email)=? AND role IN ('owner','captain') ORDER BY joined LIMIT 1").bind(env.STRATBOARD_OWNER_EMAIL?.trim().toLowerCase()||"__no_owner__").first<any>();
 const id=legacy?.id||"stratboard-owner",name=legacy?.name||"bonk",now=Date.now();
 await db.batch([
  db.prepare("INSERT INTO accounts (id,username,name,role,password_hash,salt,status,must_change,created,updated) SELECT ?,?,?,'owner',?,?,'active',1,?,? WHERE NOT EXISTS(SELECT 1 FROM owner_recovery WHERE id='owner') ON CONFLICT(id) DO UPDATE SET username=excluded.username,name=excluded.name,password_hash=excluded.password_hash,salt=excluded.salt,status='active',must_change=1,updated=excluded.updated WHERE accounts.role='owner'").bind(id,cfg.username,name,cfg.hash,cfg.salt,now,now),
  db.prepare("INSERT INTO members (id,name,email,role,joined) SELECT ?,?,'','owner',? WHERE NOT EXISTS(SELECT 1 FROM owner_recovery WHERE id='owner') ON CONFLICT(id) DO UPDATE SET role='owner'").bind(id,name,now),
  db.prepare("DELETE FROM sessions WHERE account_id=? AND NOT EXISTS(SELECT 1 FROM owner_recovery WHERE id='owner')").bind(id),
  db.prepare("INSERT OR IGNORE INTO owner_recovery (id,owner_id,code_hash,updated) VALUES ('owner',?,?,?)").bind(id,cfg.recoveryHash,now),
 ]);
}
export const recoveryDigest=digest;
export const newRecoveryCode=()=>randomHex(24);
export async function getTeamMember(request:Request){
 const h=await sessionHash(request),db=env.DB!;
 if(h){
  const member=await db.prepare("SELECT a.id,a.username,a.name,a.role,a.must_change,a.status,a.created AS joined FROM sessions s JOIN accounts a ON a.id=s.account_id WHERE s.token_hash=? AND s.expires>? AND a.status='active'").bind(h,Date.now()).first<any>();
  if(member)return member;
 }
 return null;
}
export async function createSession(id:string,expectedHash:string){
 const token=randomHex(32),hash=await digest(token),now=Date.now(),db=env.DB!;
 await db.batch([db.prepare("DELETE FROM sessions WHERE expires<=?").bind(now),db.prepare("INSERT INTO sessions (token_hash,account_id,expires) SELECT ?,id,? FROM accounts WHERE id=? AND password_hash=? AND status='active'").bind(hash,now+sessionMs,id,expectedHash)]);
 const created=await db.prepare("SELECT token_hash FROM sessions WHERE token_hash=?").bind(hash).first();
 if(!created)throw new Error("Account credentials changed during authentication");
 return cookie(token,sessionMs/1000);
}
export async function rateLimit(key:string,max:number){
 const db=env.DB!,now=Date.now(),expires=now+15*60*1000;
 await db.prepare("INSERT INTO login_attempts (key,count,expires) VALUES (?,1,?) ON CONFLICT(key) DO UPDATE SET count=CASE WHEN expires<=? THEN 1 ELSE count+1 END, expires=CASE WHEN expires<=? THEN excluded.expires ELSE expires END").bind(key,expires,now,now).run();
 const r=await db.prepare("SELECT count FROM login_attempts WHERE key=?").bind(key).first<any>();
 return Number(r?.count||0)<=max;
}
export async function audit(actor:string,target:string,action:string){
 return env.DB!.prepare("INSERT INTO account_audit (id,actor,target,action,created) VALUES (?,?,?,?,?)").bind(crypto.randomUUID(),actor,target,action,Date.now());
}
