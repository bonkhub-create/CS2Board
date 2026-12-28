import {randomBytes,pbkdf2Sync,createHash} from "node:crypto";
import {spawnSync} from "node:child_process";
// Run ONCE against a newly-deployed Worker. The secret is only a verifier.
// The initial password and emergency code never enter Git or the Worker bundle.
const password=randomBytes(18).toString("base64url"),recovery=randomBytes(24).toString("hex"),salt=randomBytes(24);
const value=JSON.stringify({username:"bonk",salt:salt.toString("hex"),hash:pbkdf2Sync(password,salt,100000,32,"sha256").toString("hex"),recoveryHash:createHash("sha256").update(recovery).digest("hex")});
const cli=process.platform==="win32"?"npx.cmd":"npx";
const res=spawnSync(cli,["wrangler","secret","put","STRATBOARD_OWNER_BOOTSTRAP"],{input:value+"\n",stdio:["pipe","inherit","inherit"],shell:process.platform==="win32"});
if(res.status!==0){console.error("Bootstrap secret could not be configured. No credentials were activated.");process.exit(1)}
console.log("\nUsername: bonk\nTemporary password: "+password+"\nRecovery code: "+recovery+"\nSave both securely. The owner is created on the next login request. Change the temporary password immediately.\n");
