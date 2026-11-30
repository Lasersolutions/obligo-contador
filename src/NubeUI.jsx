import { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { crearSincronizador, estadoFrase, usarFrase } from "./nube.js";

// ─── NUBE: estado, migración y conflictos ─────────────────────────
// Se monta sólo cuando se entró con usuario de la nube. Mantiene el
// navegador y Supabase iguales sin pisar nada en silencio.

const ordenar=(l)=>[...l].sort((a,b)=>(+a.id||0)-(+b.id||0));

export function useNube({estudio,activo,clients,setClients,config,setConfig,normClient,claveLocal}){
  const sync=useMemo(()=>activo?crearSincronizador(estudio):null,[estudio,activo]);
  const [fase,setFase]=useState("iniciando");         // frase · iniciando · migrar · listo · error
  const [estado,setEstado]=useState({ocupado:false,error:"",ultima:"",online:typeof navigator==="undefined"?true:navigator.onLine,frase:null});
  const [conflictos,setConflictos]=useState(sync?.conflictos||[]);
  const ult=useRef({clients,config});ult.current={clients,config};
  const cola=useRef(Promise.resolve());

  // Todo lo que habla con la nube pasa de a uno
  const enCola=useCallback((fn)=>{
    const p=cola.current.then(async()=>{
      setEstado(s=>({...s,ocupado:true}));
      try{const r=await fn();setEstado(s=>({...s,ocupado:false,error:"",ultima:new Date().toLocaleTimeString("es-UY",{hour:"2-digit",minute:"2-digit"})}));return r;}
      catch(e){const offline=!navigator.onLine||/fetch|network|Failed/i.test(e.message||"");
        setEstado(s=>({...s,ocupado:false,error:offline?"":(e.message||String(e)),online:offline?false:s.online}));return null;}
      finally{setConflictos([...(sync?.conflictos||[])]);}
    });
    cola.current=p.catch(()=>{});return p;
  },[sync]);

  const aplicarRemotos=useCallback((a)=>{
    if(a.clientes.size||a.borrar.size)setClients(prev=>{
      const vistos=new Set();
      const out=prev.filter(c=>!a.borrar.has(String(c.id))).map(c=>{const r=a.clientes.get(String(c.id));if(r){vistos.add(String(c.id));return normClient(r);}return c;});
      a.clientes.forEach((r,id)=>{if(!vistos.has(id))out.push(normClient(r));});
      return ordenar(out);
    });
    if(a.config)setConfig(c=>({...c,...a.config}));
  },[setClients,setConfig,normClient]);

  const traer=useCallback(()=>sync&&enCola(async()=>{
    const a=await sync.traerCambios(ult.current.clients,ult.current.config);
    aplicarRemotos(a);
  }),[sync,enCola,aplicarRemotos]);

  // Arranque: frase → primera bajada o puesta al día
  const iniciar=useCallback(async()=>{
    if(!sync)return;
    let ef;
    try{ef=await estadoFrase(estudio);}
    catch(e){setFase("error");setEstado(s=>({...s,error:navigator.onLine?e.message:"Sin conexión: se trabaja en este equipo y se sincroniza al volver."}));
      if(sync.vinculado)setFase("listo");return;}
    if(!ef.recordada){setFase("frase");setEstado(s=>({...s,frase:ef.existe?"ingresar":"crear"}));return;}
    setFase("iniciando");
    if(sync.vinculado){
      // Este equipo ya estaba sincronizado: primero sube lo que haya hecho sin conexión
      await enCola(()=>sync.subir(ult.current.clients,ult.current.config));
      await traer();
      setFase("listo");return;
    }
    const r=await enCola(()=>sync.bajarTodo());
    if(!r){setFase("error");return;}
    if(r.vacia){setFase("migrar");return;}
    // Primera vez en este equipo con la nube cargada: la nube manda, pero lo que
    // había acá queda guardado aparte por si hiciera falta.
    try{if(!localStorage.getItem(claveLocal+"_antes_nube"))localStorage.setItem(claveLocal+"_antes_nube",JSON.stringify(ult.current.clients));}catch(e){}
    setClients(ordenar(r.clientes.map(normClient)));
    if(r.config)setConfig(c=>({...c,...r.config}));
    setFase("listo");
  },[sync,estudio,enCola,traer,setClients,setConfig,normClient,claveLocal]);
  useEffect(()=>{if(activo)iniciar();},[activo,iniciar]);

  // Cada cambio local sube a los 1,5 s
  useEffect(()=>{
    if(fase!=="listo"||!sync)return;
    const t=setTimeout(()=>{if(navigator.onLine)enCola(()=>sync.subir(ult.current.clients,ult.current.config));},1500);
    return()=>clearTimeout(t);
  },[clients,config,fase,sync,enCola]);

  // Cambios de otros dispositivos: cada 30 s, al volver a la ventana y al recuperar conexión
  useEffect(()=>{
    if(fase!=="listo")return;
    const on=()=>{setEstado(s=>({...s,online:true}));enCola(()=>sync.subir(ult.current.clients,ult.current.config)).then(traer);};
    const off=()=>setEstado(s=>({...s,online:false}));
    const foco=()=>{if(document.visibilityState==="visible"&&navigator.onLine)traer();};
    const iv=setInterval(()=>{if(navigator.onLine&&document.visibilityState==="visible")traer();},30000);
    window.addEventListener("online",on);window.addEventListener("offline",off);document.addEventListener("visibilitychange",foco);
    return()=>{clearInterval(iv);window.removeEventListener("online",on);window.removeEventListener("offline",off);document.removeEventListener("visibilitychange",foco);};
  },[fase,sync,enCola,traer]);

  const migrar=()=>enCola(async()=>{await sync.subir(ult.current.clients,ult.current.config);setFase("listo");});
  const resolver=(conf,eleccion)=>enCola(async()=>{
    await sync.resolver(conf,eleccion);
    if(eleccion==="nube"){
      if(conf.tipo==="config"){if(conf.remoto)setConfig(c=>({...c,...conf.remoto}));}
      else setClients(prev=>{
        if(conf.borradoRemoto)return prev.filter(c=>String(c.id)!==conf.clave);
        const r=normClient(conf.remoto);const hay=prev.some(c=>String(c.id)===conf.clave);
        return ordenar(hay?prev.map(c=>String(c.id)===conf.clave?r:c):[...prev,r]);
      });
    }
  });
  const ponerFrase=async(frase,crear)=>{await usarFrase(estudio,frase,crear);setEstado(s=>({...s,frase:null}));await iniciar();};

  return{fase,estado,conflictos,migrar,resolver,ponerFrase,sincronizar:()=>{enCola(()=>sync.subir(ult.current.clients,ult.current.config)).then(traer);}};
}

// Chip de la barra superior + panel con detalle, migración y conflictos
export function NubeChip({nube,clients,C,F,SH}){
  const [abierto,setAbierto]=useState(false);
  const {fase,estado,conflictos}=nube;
  const nConf=conflictos.length;
  const tono=nConf||estado.error?"mal":fase==="migrar"||!estado.online?"aviso":"bien";
  useEffect(()=>{if(nConf||fase==="migrar")setAbierto(true);},[nConf,fase]);
  const col={mal:[C.redBg,C.redInk,C.redBorder,C.redFill],aviso:[C.warnBg,C.warnInk,C.warnBorder,C.warnFill],bien:[C.tint,C.blueTxt,C.border,C.blue]}[tono];
  const texto=nConf?`${nConf} conflicto${nConf>1?"s":""}`:fase==="migrar"?"Nube vacía":fase==="frase"?"Falta la frase":!estado.online?"Sin conexión":estado.error?"Nube con error":estado.ocupado?"Sincronizando…":fase==="listo"?`Nube ${estado.ultima}`:"Conectando…";
  const btn=(prim)=>({background:prim?C.blue:"transparent",color:prim?"#fff":C.navy,border:`1px solid ${prim?C.blue:C.border}`,borderRadius:7,padding:"6px 12px",fontSize:11.5,fontWeight:700,cursor:"pointer",fontFamily:F});
  const [ok,setOk]=useState(false);
  return<div style={{position:"relative",flexShrink:0}}>
    <button onClick={()=>setAbierto(a=>!a)} title="Sincronización con la nube"
      style={{display:"flex",alignItems:"center",gap:6,background:col[0],color:col[1],border:`1px solid ${col[2]}`,borderRadius:8,padding:"4px 10px",cursor:"pointer",fontFamily:F,fontSize:11,fontWeight:700,whiteSpace:"nowrap"}}>
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M7 18.5h10.2a4.3 4.3 0 0 0 .6-8.56A6 6 0 0 0 6.3 11.2 3.7 3.7 0 0 0 7 18.5Z"/></svg>
      {texto}
    </button>
    {abierto&&<>
      <div onClick={()=>setAbierto(false)} style={{position:"fixed",inset:0,zIndex:140}}/>
      <div style={{position:"absolute",right:0,top:36,width:360,maxWidth:"92vw",background:C.card,border:`1px solid ${C.border}`,borderRadius:12,boxShadow:SH.lg,zIndex:150,padding:14,fontFamily:F,fontSize:12,color:C.gray,lineHeight:1.55}}>
        {fase==="migrar"&&<>
          <div style={{fontWeight:700,color:C.navy,fontSize:13,marginBottom:6}}>La nube del estudio está vacía</div>
          <div>Este navegador tiene <b style={{color:C.navy}}>{clients.length} clientes</b>. Subilos sólo si este es el equipo con los datos reales: desde ese momento la nube es la copia que ven todos los dispositivos.</div>
          <div style={{maxHeight:130,overflowY:"auto",margin:"8px 0",padding:"6px 8px",background:C.sunken,borderRadius:8,color:C.navy}}>
            {clients.map(c=><div key={c.id}>{c.name} <span style={{color:C.dim}}>· {(c.employees||[]).length} empleados</span></div>)}
          </div>
          <label style={{display:"flex",gap:7,alignItems:"flex-start",margin:"6px 0 10px",cursor:"pointer",color:C.navy}}>
            <input type="checkbox" checked={ok} onChange={e=>setOk(e.target.checked)} style={{marginTop:3}}/>Revisé la lista: son los datos reales del estudio.
          </label>
          <button disabled={!ok||estado.ocupado} onClick={nube.migrar} style={{...btn(true),opacity:ok?1:.5}}>{estado.ocupado?"Subiendo…":"Subir a la nube"}</button>
        </>}
        {nConf>0&&<>
          <div style={{fontWeight:700,color:C.redInk,fontSize:13,marginBottom:6}}>Cambios en dos lugares a la vez</div>
          <div style={{marginBottom:8}}>Estos registros se cambiaron acá y en otro dispositivo. Elegí cuál vale; la otra versión queda en el historial de la nube.</div>
          {conflictos.map(cf=><div key={cf.tipo+cf.clave} style={{border:`1px solid ${C.redBorder}`,borderRadius:8,padding:"8px 10px",marginBottom:8}}>
            <div style={{fontWeight:700,color:C.navy}}>{cf.nombre}</div>
            <div style={{fontSize:11}}>En la nube: {cf.borradoRemoto?"lo dieron de baja":"otra versión"}{cf.quien?` · ${cf.quien}`:""}{cf.cuando?` · ${new Date(cf.cuando).toLocaleString("es-UY",{day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"})}`:""}</div>
            <div style={{display:"flex",gap:6,marginTop:6}}>
              <button onClick={()=>nube.resolver(cf,"mia")} style={btn(true)}>Usar la de este equipo</button>
              <button onClick={()=>nube.resolver(cf,"nube")} style={btn(false)}>Usar la de la nube</button>
            </div>
          </div>)}
        </>}
        {fase!=="migrar"&&nConf===0&&<>
          <div style={{fontWeight:700,color:C.navy,fontSize:13,marginBottom:4}}>{!estado.online?"Trabajando sin conexión":estado.error?"No se pudo sincronizar":"Sincronizado con la nube"}</div>
          <div>{!estado.online?"Todo se sigue guardando en este equipo y sube solo cuando vuelva la conexión.":estado.error?estado.error:`Los cambios suben solos y los de otros dispositivos llegan cada 30 segundos. Última sincronización: ${estado.ultima||"—"}.`}</div>
          <div style={{marginTop:6}}>Las credenciales de los clientes viajan cifradas con la frase del estudio.</div>
          <button onClick={nube.sincronizar} style={{...btn(false),marginTop:10}}>Sincronizar ahora</button>
        </>}
      </div>
    </>}
  </div>;
}

// Frase del estudio: se crea una vez y se ingresa una vez por dispositivo
export function FraseModal({modo,onListo,C,F,SH}){
  const [a,setA]=useState("");const [b,setB]=useState("");const [err,setErr]=useState("");const [ocupado,setOcupado]=useState(false);
  const crear=modo==="crear";
  const ir=async()=>{
    setErr("");
    if(crear&&a!==b){setErr("Las dos frases no coinciden.");return;}
    setOcupado(true);
    try{await onListo(a,crear);}catch(e){setErr(e.message||String(e));}
    setOcupado(false);
  };
  const inp={width:"100%",boxSizing:"border-box",padding:"10px 11px",borderRadius:9,border:`1px solid ${C.border}`,fontFamily:F,fontSize:14,background:C.card,color:C.navy,marginTop:6};
  return<div style={{position:"fixed",inset:0,background:"#00000080",zIndex:300,display:"flex",alignItems:"center",justifyContent:"center",padding:16}}>
    <div style={{background:C.card,borderRadius:16,padding:"26px 26px 22px",width:420,maxWidth:"94vw",boxShadow:SH.overlay,fontFamily:F}}>
      <div style={{fontSize:17,fontWeight:800,color:C.navy,marginBottom:6}}>{crear?"Creá la frase del estudio":"Frase del estudio"}</div>
      <div style={{fontSize:12.5,color:C.gray,lineHeight:1.55,marginBottom:10}}>
        {crear?<>Con esta frase se cifran las credenciales de los clientes (DGI, BPS, e-factura…) antes de subirlas. En la nube nadie las puede leer sin ella. <b style={{color:C.redInk}}>Si se pierde, las credenciales no se recuperan</b>: guardala en un lugar seguro y pasala sólo a quien trabaje en el estudio.</>
          :<>Ingresá la frase del estudio para abrir las credenciales de los clientes en este dispositivo. Se pide una sola vez por equipo.</>}
      </div>
      <input type="password" value={a} onChange={e=>setA(e.target.value)} placeholder="Frase (mínimo 8 caracteres)" style={inp} autoFocus onKeyDown={e=>e.key==="Enter"&&!crear&&ir()}/>
      {crear&&<input type="password" value={b} onChange={e=>setB(e.target.value)} placeholder="Repetila" style={inp} onKeyDown={e=>e.key==="Enter"&&ir()}/>}
      {err&&<div style={{color:C.redTxt,fontSize:12,marginTop:8}}>{err}</div>}
      <button onClick={ir} disabled={ocupado} style={{marginTop:14,width:"100%",background:C.blue,color:"#fff",border:"none",borderRadius:10,padding:"11px",fontSize:14,fontWeight:700,cursor:"pointer",fontFamily:F,opacity:ocupado?.6:1}}>{ocupado?"Verificando…":crear?"Crear frase":"Abrir"}</button>
    </div>
  </div>;
}
