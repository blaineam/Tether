import w from "./src/index.js";
const env={LOBBY:{idFromName:x=>x,get:()=>({fetch:async()=>new Response("ok")})}};
const r=async(o)=>(await w.fetch(new Request("https://r.example/ws/ABCDE",{headers:{Upgrade:"websocket",...(o?{Origin:o}:{})}}),env)).status;
import assert from "node:assert/strict";
// No Origin (native), same host, loopback and "null" are allowed; a foreign website is refused.
assert.deepEqual([await r(), await r("https://r.example"), await r("http://localhost:3000"), await r("null"), await r("https://evil.test")], [200, 200, 200, 200, 403]);
const codes=new Set();for(let i=0;i<200;i++){const j=await (await w.fetch(new Request("https://r.example/api/new"),env)).json();if(!/^[A-Z0-9]{5}$/.test(j.code))throw 1;codes.add(j.code)}assert.ok(codes.size > 150); console.log('relay security checks ok');
