import {env} from "cloudflare:workers";
import {getTeamMember,sessionHash,createSession,clearedCookie,credentials,hashPassword,safeEqual,usernameOf,validPassword,json,sameOrigin,rateLimit,ensureOwner,recoveryDigest,newRecoveryCode} from "../../../lib/team-auth";
export const dynamic="force-dynamic";
export async function GET(request:Request){
 await ensureOwner();
 const member=await getTeamMember(request);
 return member?json({member}):json({error:"Please sign in."},401);
}
export async function POST(request:Request){
 if(!sameOrigin(request))return json({error:"Invalid origin"},403);
 try{
  const db=env.DB!,body=await request.json() as any,now=Date.now();
  await ensureOwner();
  if(body.action==="login"){
   const username=usernameOf(body.username),password=body.password;
   if(!username||username.length>32||typeof password!=="string"||password.length>128)return json({error:"Invalid username or password."},401);
   const ip=request.headers.get("cf-connecting-ip")||"unknown";
   const [userOK,ipOK]=await Promise.all([rateLimit("user:"+username,8),rateLimit("ip:"+ip,40)]);
   if(!userOK||!ipOK)return json({error:"Too many attempts. Try again in 15 minutes."},429);
   const a=await db.prepare("SELECT * FROM accounts WHERE username=?").bind(username).first<any>();
   const hash=await hashPassword(password,a?.salt||"000000000000000000000000000000000000000000000000");
   if(!a||a.status!=="active"||!safeEqual(hash,a.password_hash))return json({error:"Invalid username or password."},401);
   await db.batch([db.prepare("DELETE FROM login_attempts WHERE key=?").bind("user:"+username),db.prepare("UPDATE accounts SET last_login=? WHERE id=?").bind(now,a.id)]);
   return json({ok:true,mustChange:!!a.must_change},200,await createSession(a.id,a.password_hash));
  }
  if(body.action==="recoverOwner"){
   const code=String(body.code||"").trim().toLowerCase(),ip=request.headers.get("cf-connecting-ip")||"unknown";
   if(!/^[a-f0-9]{48}$/.test(code)||!validPassword(body.password))return json({error:"Enter your 48-character owner recovery code and a password of 12–128 characters."},400);
   if(!await rateLimit("recovery:"+ip,8))return json({error:"Too many attempts. Try again in 15 minutes."},429);
   const hash=await recoveryDigest(code),entry=await db.prepare("SELECT owner_id,code_hash FROM owner_recovery WHERE id='owner'").first<any>();
   if(!entry||!safeEqual(hash,entry.code_hash))return json({error:"Invalid or already used recovery code."},403);
   const c=await credentials(body.password),nextCode=newRecoveryCode(),nextHash=await recoveryDigest(nextCode);
   // All writes are conditional on the same old verifier inside one atomic batch.
   await db.batch([
    db.prepare("UPDATE accounts SET password_hash=?,salt=?,must_change=0,updated=? WHERE role='owner' AND id=(SELECT owner_id FROM owner_recovery WHERE id='owner' AND code_hash=?)").bind(c.hash,c.salt,now,hash),
    db.prepare("DELETE FROM sessions WHERE account_id=(SELECT owner_id FROM owner_recovery WHERE id='owner' AND code_hash=?)").bind(hash),
    db.prepare("UPDATE owner_recovery SET code_hash=?,updated=? WHERE id='owner' AND code_hash=?").bind(nextHash,now,hash),
   ]);
   const result=await db.prepare("SELECT code_hash FROM owner_recovery WHERE id='owner'").first<any>();
   if(!result||!safeEqual(result.code_hash,nextHash))return json({error:"Recovery code has already been used."},409);
   return json({ok:true,recoveryCode:nextCode},200,clearedCookie());
  }
  if(body.action==="logout"){
   const hash=await sessionHash(request);if(hash)await db.prepare("DELETE FROM sessions WHERE token_hash=?").bind(hash).run();
   return json({ok:true},200,clearedCookie());
  }
  const member=await getTeamMember(request);
  if(!member)return json({error:"Sign in with your Stratboard account."},401);
  if(body.action==="rotateRecovery"){
   if(member.role!=="owner"||member.must_change)return json({error:"Owner access required."},403);
   if(typeof body.password!=="string"||body.password.length>128)return json({error:"Enter your current password."},400);
   if(!await rateLimit("rotate:"+member.id,8))return json({error:"Too many attempts. Try again in 15 minutes."},429);
   const a=await db.prepare("SELECT password_hash,salt FROM accounts WHERE id=? AND role='owner'").bind(member.id).first<any>();
   if(!a||!safeEqual(await hashPassword(body.password,a.salt),a.password_hash))return json({error:"Current password is incorrect."},403);
   const code=newRecoveryCode(),hash=await recoveryDigest(code);
   const result=await db.prepare("UPDATE owner_recovery SET code_hash=?,updated=? WHERE id='owner' AND owner_id=? AND EXISTS(SELECT 1 FROM accounts WHERE id=? AND password_hash=?)").bind(hash,now,member.id,member.id,a.password_hash).run();
   if(!result.meta.changes)return json({error:"Credentials changed; sign in again."},409);
   return json({ok:true,recoveryCode:code});
  }
  if(body.action==="password"){
   if(!validPassword(body.password)||body.oldPassword===body.password||typeof body.oldPassword!=="string"||body.oldPassword.length>128)return json({error:"Choose a different password of 12–128 characters."},400);
   if(!await rateLimit("password:"+member.id,8))return json({error:"Too many attempts. Try again in 15 minutes."},429);
   const a=await db.prepare("SELECT * FROM accounts WHERE id=? AND status='active'").bind(member.id).first<any>();
   if(!a||!safeEqual(await hashPassword(body.oldPassword,a.salt),a.password_hash))return json({error:"Current password is incorrect."},403);
   const c=await credentials(body.password);
   // Guard password changes against a concurrent administrator reset.
   const changed=await db.prepare("UPDATE accounts SET password_hash=?,salt=?,must_change=0,updated=? WHERE id=? AND password_hash=? AND status='active'").bind(c.hash,c.salt,now,a.id,a.password_hash).run();
   if(!changed.meta.changes)return json({error:"Password was reset. Sign in again."},409);
   await db.prepare("DELETE FROM sessions WHERE account_id=?").bind(a.id).run();
   return json({ok:true},200,await createSession(a.id,c.hash));
  }
  return json({error:"Invalid action"},400);
 }catch(e){console.error("Authentication operation failed",e);return json({error:"Unable to complete authentication."},500)}
}
