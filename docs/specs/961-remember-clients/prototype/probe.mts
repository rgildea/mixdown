// #961: tries proto.sql through the raw Auth and REST APIs, as an attacker or a client's browser would. Local stack only.
// Before: in supabase/config.toml set [auth.email] enable_confirmations = true (as production has it) and otp_length = 8,
// make the magic_link and email_change templates contain "CODE:{{ .Token }}:", restart the stack, run proto.sql, and seed
// users with `npm run db:users`. Then: node probe.mts <a seeded engineer's email>
import { execFileSync } from "node:child_process";
import { randomUUID as id } from "node:crypto";
const status = JSON.parse(execFileSync("npx", ["supabase", "status", "-o", "json"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
const U: string = status.API_URL, M: string = status.MAILPIT_URL, ANON: string = status.ANON_KEY;
if (!U.startsWith("http://127.0.0.1:")) throw new Error("local stack only");
const sql=(q: string)=>execFileSync("psql",["postgresql://postgres:postgres@127.0.0.1:55322/postgres","-qAtX","-v","ON_ERROR_STOP=1"],{input:q,encoding:"utf8"}).trim();
const api=async(path: string, { tok = ANON, method = "POST", body, prefer }: { tok?: string; method?: string; body?: unknown; prefer?: string } = {}): Promise<{ s: number; b: any }>=>{const r=await fetch(U+path,{method,headers:{apikey:ANON,Authorization:`Bearer ${tok}`,"content-type":"application/json",...(prefer?{Prefer:prefer}:{})},body:body?JSON.stringify(body):undefined});const t=await r.text();let j;try{j=JSON.parse(t)}catch{j=t}return{s:r.status,b:j}};
const anon=async(data?: unknown)=>(await api("/auth/v1/signup",{body:{data}})).b;
const mail=async(to: string,after=0)=>{for(let i=0;i<20;i++){const r=await (await fetch(`${M}/api/v1/search?query=${encodeURIComponent("to:"+to)}`)).json();if(r.messages.length>after){const m=await(await fetch(`${M}/api/v1/message/${r.messages[0].ID}`)).json();return{subj:m.Subject,html:m.HTML,code:m.HTML.match(/CODE:(\d+)/)?.[1],hash:m.HTML.match(/HASH:([^:]+)/)?.[1]}}await new Promise(r=>setTimeout(r,150))}return null};
const T=Date.now();let bad=0;
const ok=(l: string,c: boolean,x: unknown="")=>{if(!c)bad++;console.log(c?"PASS":"FAIL",l,c?"":JSON.stringify(x))};
const rpc=(tok: string,f: string,b={})=>api("/rest/v1/rpc/"+f,{tok,body:b});
// a project with one track, two versions, a link
const dev=sql(`select id from auth.users where email='${process.argv[2]}'`),ws=sql(`select workspace_id from public.workspace_members where user_id='${dev}'`);
const p=id(),t=id(),v=id(),tok=(id()+id()).replace(/-/g,"").slice(0,40);
const key=`${ws}/${t}/v1-${id()}.wav`;
sql(`begin;insert into public.projects(id,workspace_id,title,created_by) values('${p}','${ws}','Spike','${dev}');
insert into public.tracks(id,workspace_id,project_id,title,created_by) values('${t}','${ws}','${p}','One','${dev}');
insert into public.share_links(project_id,token,created_by) values('${p}','${tok}','${dev}');
select set_config('request.jwt.claims','{"sub":"${dev}","role":"authenticated"}',true);
select public.reserve_storage('[{"key":"${key}","size":1000}]');
insert into public.versions(name,id,track_id,version_number,object_key,original_filename,mime_type,size_bytes,created_by,duration_ms) values('Mix 1','${v}','${t}',1,'${key}','a.wav','audio/wav',1000,'${dev}',60000);commit;`);
const guest=async(n="J.M.")=>{const g=await anon({display_name:n});await rpc(g.access_token,"redeem_share_link",{link_token:tok});return g};
const comment=(g: any,body: string)=>api("/rest/v1/comments",{tok:g.access_token,body:{track_id:t,version_id:v,at_ms:1000,body,author_name:"J.M."},prefer:"return=representation"});
const review=(g: any,verdict: string)=>rpc(g.access_token,"submit_review",{p_project_id:p,p_verdicts:[{track_id:t,version_id:v,verdict}],p_note:null,p_display_name:"J.M."});
const askChange=(g: any,email: string)=>api("/auth/v1/user",{tok:g.access_token,method:"PUT",body:{email}});
const E=`jm${T}@example.test`;
// 1 register on the laptop
const lap=await guest();const c1=await comment(lap,"From the laptop");ok("laptop comments",c1.s===201,c1);
await rpc(lap.access_token,"record_version_play",{p_version_id:v,p_heard_ms:5000});
await askChange(lap,E);let m=await mail(E);
ok("code is 8 digits",m.code.length===8,m.code);
const reg=await api("/auth/v1/verify",{body:{type:"email_change",email:E,token:m.code}});
ok("register: same user id",reg.b.user?.id===lap.user.id&&reg.b.user.is_anonymous===false,reg);
const L=reg.b;
ok("register: no studio",sql(`select count(*) from public.workspace_members where user_id='${L.user.id}'`)==="0");
ok("register: name kept",L.user.user_metadata.display_name==="J.M.");
const ed=await rpc(L.access_token,"edit_comment",{comment_id:c1.b[0].id,new_body:"Edited"});ok("laptop still edits its comment",ed.s<300,ed);
// 2 phone comments as a guest first, then signs in
const ph=await guest();const c2=await comment(ph,"From the phone");
await rpc(ph.access_token,"record_version_play",{p_version_id:v,p_heard_ms:7000});
ok("today's bug: phone can't edit laptop comment",(await rpc(ph.access_token,"edit_comment",{comment_id:c1.b[0].id,new_body:"x"})).s>=400);
const ex=await askChange(ph,E);ok("known address answers email_exists",ex.b.error_code==="email_exists",ex);
const sec=(await rpc(ph.access_token,"start_guest_handoff")).b;
await api("/auth/v1/otp",{body:{email:E,create_user:false}});m=await mail(E,1);
const P=(await api("/auth/v1/verify",{body:{type:"email",email:E,token:m.code}})).b;
ok("phone signs in to the same account",P.user?.id===L.user.id,P);
ok("laptop still signed in",(await api("/auth/v1/user",{tok:L.access_token,method:"GET"})).s===200);
ok("stranger can't finish with a made-up secret",(await rpc(P.access_token,"finish_guest_handoff",{p_secret:"00"})).b===false);
ok("a guest can't finish",(await rpc((await anon()).access_token,"finish_guest_handoff",{p_secret:sec})).s>=400);
const h=await rpc(P.access_token,"finish_guest_handoff",{p_secret:sec});ok("handoff",h.b===true,h);
ok("handoff works once",(await rpc(P.access_token,"finish_guest_handoff",{p_secret:sec})).b===false);
ok("phone's guest comment is now the account's",(await rpc(P.access_token,"edit_comment",{comment_id:c2.b[0].id,new_body:"y"})).s<300);
ok("plays add up",sql(`select heard_ms from public.version_plays where version_id='${v}' and user_id='${L.user.id}'`)==="12000",sql(`select * from public.version_plays where version_id='${v}'`));
const rc=await review(P,"request_changes");ok("Request changes from the phone, comment from the laptop",rc.s===200,rc);
// 3 approvals on both sides
const g3=await guest();await review(g3,"approve");const s3=(await rpc(g3.access_token,"start_guest_handoff")).b;
await rpc(P.access_token,"finish_guest_handoff",{p_secret:s3});
ok("guest's approval moves",sql(`select count(*) from public.review_actions where version_id='${v}' and action='approve' and actor_id='${L.user.id}'`)==="1");
const g4=await guest();await review(g4,"approve");await rpc(P.access_token,"finish_guest_handoff",{p_secret:(await rpc(g4.access_token,"start_guest_handoff")).b});
ok("second approval of one version stays the guest's",sql(`select count(*) from public.review_actions where version_id='${v}' and action='approve' and actor_id='${L.user.id}'`)==="1");
// 4 attacks
const at=await anon();
ok("client password refused",(await api("/auth/v1/user",{tok:P.access_token,method:"PUT",body:{password:"abcdefgh1!"}})).s>=400);
const pw=`pw${T}@example.test`;const r=await askChangePw(at,pw);
async function askChangePw(g: any,e: string){return api("/auth/v1/user",{tok:g.access_token,method:"PUT",body:{email:e,password:"abcdefgh1!"}})}
ok("guest email+password refused",r.s>=400,r);
ok("client can't move to another address",await(async()=>{const e2=`other${T}@example.test`;const a=await api("/auth/v1/user",{tok:P.access_token,method:"PUT",body:{email:e2}});const mm=await mail(e2);if(!mm)return a.s>=400;const x=await api("/auth/v1/verify",{body:{type:"email_change",email:e2,token:mm.code}});return sql(`select email from auth.users where id='${L.user.id}'`)===E})());
ok("signup with password still refused",(await api("/auth/v1/signup",{body:{email:`n${T}@example.test`,password:"abcdefgh1!"}})).s>=400);
ok("magic link can't create an account",(await api("/auth/v1/otp",{body:{email:`n${T}@example.test`,create_user:true}})).s>=400);
ok("client isn't an engineer: accept_terms",(await rpc(P.access_token,"accept_terms",{p_version:"x"})).b.code==="42501");
ok("client can't make a profile",(await api("/rest/v1/profiles",{tok:P.access_token,body:{display_name:"X"}})).s>=400);
ok("client can't make a workspace",(await api("/rest/v1/workspaces",{tok:P.access_token,body:{name:"X"}})).s>=400);
ok("client can't make a project",(await api("/rest/v1/projects",{tok:P.access_token,body:{workspace_id:ws,title:"X"}})).s>=400);
ok("client can't read the link's token",(await api("/rest/v1/share_links?select=token",{tok:P.access_token,method:"GET"})).b.length===0);
ok("engineer keeps is_engineer",sql(`begin; select set_config('request.jwt.claims','{"sub":"${dev}"}',true); select private.is_engineer(); commit;`).endsWith("t"));
// 5 two guests race for one address; the first to type the code wins
const r1=await anon(),r2=await anon(),RE=`race${T}@example.test`;await askChange(r1,RE);const m1=await mail(RE);await new Promise(z=>setTimeout(z,1100));await askChange(r2,RE);const m2=await mail(RE,1);
const w1=await api("/auth/v1/verify",{body:{type:"email_change",email:RE,token:m1.code}}),w2=await api("/auth/v1/verify",{body:{type:"email_change",email:RE,token:m2.code}});
console.log("INFO two guests, one address: first",w1.s,w1.b.user?.id===r1.user.id,w1.b.error_code,"second",w2.s,w2.b.user?.id===r2.user.id?"r2":w2.b.user?.id===r1.user.id?"r1":"",w2.b.error_code);
// 6 client later invited; delete
sql(`insert into private.invites(email) values('${E}') on conflict do nothing`);
ok("invited client has no studio until the invite makes one",sql(`select count(*) from public.workspace_members where user_id='${L.user.id}'`)==="0");
const d=await rpc(P.access_token,"delete_client_account");ok("delete account",d.s<300,d);
ok("approval stays with its name",sql(`select display_name||':'||coalesce(actor_id::text,'-') from public.review_actions where version_id='${v}' and action='approve' order by created_at limit 1`)==="J.M.:-");
ok("deleted: sign-in code refused",(await api("/auth/v1/otp",{body:{email:`gone${T}@example.test`,create_user:false}})).s===422);
console.log(bad?bad+" failed":"all passed");
