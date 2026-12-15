import { useEffect, useRef, useState } from "react";
import { useAuth } from "./AuthContext";
import { API_BASE } from "./api";

// Sitenin geri kalanıyla aynı backend adresi (Vercel: VITE_API_BASE=https://…/api)
const apiBase=API_BASE.trim().replace(/\/+$/,"");
const allowedKeys=["orient_prestige_crm_v1_3_clean","crm-auto-choices-v2","crm-match-open"];
const notice={detail:"Bağlantı kesildi. Yeni gönderimden önce kuyruğu kontrol edin."};

// Token yalnızca HTTPS üzerinden gönderilir; göreli "/api" (yerel geliştirme) bilerek kabul edilmez
function isHttpsUrl(url){
  try{return new URL(url).protocol==="https:"}catch{return false}
}
export default function CrmPage(){
  const {token,user}=useAuth();
  const view=useRef(null);
  const [page,setPage]=useState(null);
  const [reload,refresh]=useState(0);
  const [error,setError]=useState("");
  useEffect(()=>{
    setPage(null);setError("");
    if (!token) return;
    if(!isHttpsUrl(apiBase)){
      setError("CRM için güvenli sunucu adresi tanımlanmamış.");return;
    }
    const prefix="tf-crm-v1/"+JSON.stringify([user?.role,user?.name])+"/";
    const stop=new AbortController();
    const saved={};
    try {for(const k of allowedKeys){const v=sessionStorage.getItem(prefix+k);if(v!=null)saved[k]=v}}catch{/* disabled storage */}
    async function rpc(op,body={}){
      try{
        if(localStorage.getItem("admin_token")!==token)throw Error();
        const r=await fetch(apiBase+"/crm/rpc",{
          method:"POST",credentials:"omit",redirect:"error",cache:"no-store",signal:stop.signal,
          headers:{"content-type":"application/json","x-admin-token":token},
          body:JSON.stringify({op,body})
        });
        if(r.status===401){ // gövdesi JSON değil
          if(!stop.signal.aborted)setError("Oturumunuzu yenileyin.");
          return {status:401,data:notice};
        }
        const result=await r.json();
        return {status:r.status,data:result.data??notice};
      } catch {return {status:502,data:notice}}
    }
    async function receive(e){
      const frame=view.current?.contentWindow;
      const m=e.data;
      if(!frame || frame!==e.source || e.origin!=="null" || m?.crm!==1 || stop.signal.aborted)return;
      if(allowedKeys.includes(m.save)){
        try{
          if(m.value===null)sessionStorage.removeItem(prefix+m.save);
          else if(typeof m.value==="string")sessionStorage.setItem(prefix+m.save,m.value);
        }catch{/* unavailable storage */}
        return
      }
      if(m.refresh){refresh(x=>x+1);return}
      if(typeof m.alertText==="string"){window.alert(m.alertText);return}
      if(!Number.isSafeInteger(m.id) || m.op==="ui")return;
      const result=typeof m.question==="string"?window.confirm(m.question):await rpc(m.op,m.body);
      if(!stop.signal.aborted && frame===view.current?.contentWindow)frame.postMessage({crm:1,id:m.id,result},"*");
    }
    window.addEventListener("message",receive);
    const changed=e=>{if(e.key==="admin_token"||!e.key){stop.abort();setPage(null);setError("Oturum değişti. Sayfayı yenileyin.")}};
    window.addEventListener("storage",changed);
    rpc("ui").then(({status,data})=>{
      if(stop.signal.aborted)return;
      if(status!==200 || typeof data!=="string" || !data.includes("/*CRM_SEED*/{}")){
        setError(status===401?"Oturumunuzu yenileyin.":"CRM bağlantısı hazır değil.");return
      }
      const seed=JSON.stringify(saved).replaceAll("<","\\u003c");
      setPage({token,html:data.replace("/*CRM_SEED*/{}",()=>seed)});
    });
    return ()=>{stop.abort();window.removeEventListener("message",receive);window.removeEventListener("storage",changed)};
  },[token,user?.name,user?.role,reload]);
  if(!token)return <p>Broker CRM için giriş yapın.</p>;
  if(error)return <div role="alert" style={{padding:32}}>{error} <button onClick={()=>refresh(x=>x+1)}>Tekrar dene</button></div>;
  if(!page || page.token!==token)return <p role="status">Broker CRM yükleniyor…</p>;
  return <iframe ref={view} title="Broker CRM" sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
    referrerPolicy="no-referrer" srcDoc={page.html} style={{width:"100%",flex:"1 1 auto",minHeight:0,border:0}} />;
}
