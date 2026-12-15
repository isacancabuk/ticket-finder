import express from "express";
import https from "node:https";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { identifyPricingUser } from "../middleware/pricingAuth.js";

const router = express.Router();
const ops = new Set([
  "ui", "matching", "inbox/list", "settings",
  ...["state","check","preview","confirm","plan","start","stop","pause","cancel"].map(x => "mail/"+x)
]);
let tls;
function clientConfig(){
  if (!tls) {
    const read = key => readFileSync(process.env[key]);
    tls = {
      ca: read("CRM_OVH_CERT"), cert: read("CRM_CLIENT_CERT"), key: read("CRM_CLIENT_KEY"),
      servername: "orient-crm.internal", rejectUnauthorized: true, minVersion: "TLSv1.2"
    };
  }
  return tls;
}

router.post("/rpc", (req,res,next) => {
  res.set({"Cache-Control":"no-store, private","X-Content-Type-Options":"nosniff"});
  if (process.env.CRM_ENABLED !== "1") return res.sendStatus(503);
  if (req.get("origin") !== "https://ticket-finder-alpha.vercel.app" || !req.is("application/json")) return res.sendStatus(403);
  const user=identifyPricingUser(req.get("x-admin-token"));
  if (!user) return res.sendStatus(401);
  res.locals.crmActor=createHash("sha256").update(JSON.stringify([user.role,user.name])).digest("hex");
  next();
}, express.json({ limit:"512kb" }), (req,res) => {
  const {op,body={}}=req.body || {};
  if (!ops.has(op) || !body || typeof body!=="object" || Array.isArray(body)) return res.sendStatus(400);
  const ui=op==="ui";
  const payload=ui ? "" : JSON.stringify(body);
  const fail=()=>{if(!res.headersSent && !res.destroyed) res.status(502).json({detail:"CRM bağlantısı kurulamadı. Gönderimi tekrarlamadan önce kuyruk durumunu kontrol edin."})};
  try {
    const upstream=https.request({
      ...clientConfig(), hostname:"127.0.0.1",port:18195,agent:false,
      method:ui?"GET":"POST",path:ui?"/ui":"/api/"+op,
      headers:{"x-crm-actor":res.locals.crmActor,"content-type":"application/json","content-length":Buffer.byteLength(payload)}
    }, response=>{
      const parts=[];let n=0;
      response.on("error",fail);
      response.on("data",chunk=>{
        n+=chunk.length;
        if(n>20*1024*1024){response.destroy();fail();return}
        parts.push(chunk);
      });
      response.on("end",()=>{
        if(res.headersSent || res.destroyed)return;
        const status=response.statusCode;
        if(status>=500 || (status>=300 && status<400))return fail();
        const text=Buffer.concat(parts).toString("utf8");
        try {res.status(status).json({data:ui && status===200 ? text : JSON.parse(text)})}
        catch {fail()}
      });
    });
    upstream.on("error",fail);
    upstream.setTimeout(73000,()=>upstream.destroy(new Error("timeout")));
    res.on("close",()=>{if(!res.writableEnded)upstream.destroy()});
    upstream.end(payload);
  } catch {fail()}
});
export default router;
