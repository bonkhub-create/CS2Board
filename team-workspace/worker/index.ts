import boardHtml from "../private/board.html";
import workspaceHtml from "../private/workspace.html";
import {getTeamMember} from "../lib/team-auth";
import * as auth from "../app/api/auth/route";
import * as team from "../app/api/team/route";

export default {
 async fetch(request:Request,env:{ASSETS:Fetcher}):Promise<Response>{
  const url=new URL(request.url);
  const path=url.pathname.replace(/\/$/,"")||"/";
  if(path==="/api/auth"||path==="/api/team"){
   const module=path==="/api/auth"?auth:team;
   if(request.method==="GET")return module.GET(request);
   if(request.method==="POST")return module.POST(request);
   return new Response("Method not allowed",{status:405,headers:{Allow:"GET, POST"}});
  }
  if(["/","/board","/board.html","/workspace","/workspace.html"].includes(path)){
   const member=await getTeamMember(request);
   if(!member||member.must_change)return Response.redirect(new URL("/login.html"+(member?.must_change?"?change=1":""),url),302);
   const html=path.startsWith("/board")?boardHtml:workspaceHtml;
   return new Response(html,{headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"same-origin","X-Frame-Options":"SAMEORIGIN"}});
  }
  if(path==="/login"||path==="/login.html"){
   const asset=new URL("/login.html",url);
   const r=await env.ASSETS.fetch(new Request(asset,request));
   const h=new Headers(r.headers);h.set("Cache-Control","no-store");h.set("X-Frame-Options","DENY");h.set("Referrer-Policy","same-origin");
   return new Response(r.body,{status:r.status,headers:h});
  }
  // Only explicitly public static assets are reachable without a session.
  if(["/favicon.svg","/gothic.css","/workspace.css","/login.js","/workspace.js","/team-notes.js","/utility-icons.png"].includes(path))return env.ASSETS.fetch(request);
  return new Response("Not found",{status:404,headers:{"Cache-Control":"no-store"}});
 }
};
