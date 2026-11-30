import { useState, useMemo, useEffect, useRef, useCallback } from "react";
import PLAN from "./contab/plan.json";
import GUIA from "./contab/guia.json";
import { normalizar, calcular, mesLargo, mesCorto, sumarMeses } from "./contab/motor.js";
import { idDePlanilla, leerGoogle, leerXlsx } from "./contab/fuente.js";

// ─── CONTABILIDAD ─────────────────────────────────────────────────
// Lee la planilla de gestión de una empresa (Google Sheets en vivo o un
// .xlsx), la pasa por el plan de cuentas y la muestra como estados
// contables. La configuración vive en config.contab y se guarda con el resto
// de Obligo; los datos leídos se guardan aparte como copia local.

const FUENTE_DELMAU={id:"delmau",nombre:"DELMAU SAS",sheetId:"1TtddsVM2CjVVpVTNkgqs5G8AvIm5NA2jlnNa9MKlHG0",tc:40.5,inicioEjercicio:10,
  manual:{bancos:[{nombre:"Banco Scotiabank",saldo:null},{nombre:"Banco BROU",saldo:null},{nombre:"Prex",saldo:null},{nombre:"Mercado Pago",saldo:null},{nombre:"Efectivo",saldo:null}]}};
const CONTAB_DEFAULT={fuentes:[FUENTE_DELMAU],activa:"delmau"};
const claveCopia=(id)=>`obligo_contab_${id}`;

// Paleta de series validada (dataviz): cada modo tiene sus propios pasos
const SERIES={claro:{s1:"#2a78d6",s2:"#eb6834",s3:"#1baf7a"},oscuro:{s1:"#3987e5",s2:"#d95926",s3:"#199e70"}};

const fmt=(n,d=0)=>new Intl.NumberFormat("es-UY",{minimumFractionDigits:d,maximumFractionDigits:d}).format(n||0);
const usd=(n)=>`${n<0?"−":""}US$ ${fmt(Math.abs(n))}`;
const corto=(n)=>{const a=Math.abs(n);const s=n<0?"−":"";return a>=1e6?`${s}${fmt(a/1e6,1)} M`:a>=1e4?`${s}${fmt(a/1e3)} k`:a>=1e3?`${s}${fmt(a/1e3,1)} k`:`${s}${fmt(a)}`;};
const pct=(x)=>x==null||!isFinite(x)?"—":`${fmt(x*100,1)}%`;

function guardarCopia(id,datos){
  try{
    const s=JSON.stringify(datos);
    localStorage.setItem(claveCopia(id),s);
    if(localStorage.getItem(claveCopia(id))!==s)return{ok:false,error:"el navegador no confirmó lo escrito"};
    return{ok:true,bytes:s.length};
  }catch(e){return{ok:false,error:e&&e.name==="QuotaExceededError"?"no queda espacio en el navegador":(e.message||String(e))};}
}
function leerCopia(id){try{const s=localStorage.getItem(claveCopia(id));return s?JSON.parse(s):null;}catch(e){return null;}}

export default function Contabilidad({config,setConfig,ui,isMobile}){
  const {C,F,FN,SH}=ui;
  const oscuro=C.bg==="#0B1220";
  const S=oscuro?SERIES.oscuro:SERIES.claro;
  const contab=config.contab||CONTAB_DEFAULT;
  const fuente=contab.fuentes.find(f=>f.id===contab.activa)||contab.fuentes[0];
  // Toda escritura parte del valor vigente (nunca del config del render)
  const updFuente=useCallback((fn)=>setConfig(c=>{
    const cb=c.contab||CONTAB_DEFAULT;
    return{...c,contab:{...cb,fuentes:cb.fuentes.map(f=>f.id===(cb.activa||cb.fuentes[0].id)?fn(f):f)}};
  }),[setConfig]);

  const [datos,setDatos]=useState(()=>leerCopia(fuente.id));
  const [estado,setEstado]=useState({cargando:false,error:"",copia:null});
  const [tab,setTab]=useState("resumen");
  const [periodo,setPeriodo]=useState({tipo:"ejercicio"});
  const refArchivo=useRef(null);

  const recibir=useCallback((crudo,origen)=>{
    const base=normalizar(crudo,PLAN);
    if(!base.movs.length)throw new Error("La planilla no tiene movimientos con fecha e importe en INGRESOS, COMPRAS o EGRESOS.");
    const d={base,origen,leido:new Date().toISOString(),avisos:crudo.avisos||[]};
    setDatos(d);
    setEstado(s=>({...s,cargando:false,error:"",copia:guardarCopia(fuente.id,d)}));
  },[fuente.id]);

  const actualizar=useCallback(async(otroId)=>{
    const id=idDePlanilla(typeof otroId==="string"?otroId:fuente.sheetId);
    if(!id){setEstado(s=>({...s,error:"Falta el enlace o ID de la planilla de Google (pestaña Fuente)."}));return;}
    setEstado(s=>({...s,cargando:true,error:""}));
    try{const XLSX=await import("xlsx");recibir(await leerGoogle(id,PLAN,XLSX),"Google Sheets");}
    catch(e){setEstado(s=>({...s,cargando:false,error:e.message||String(e)}));}
  },[fuente.sheetId,recibir]);

  const subir=async(file)=>{
    if(!file)return;
    setEstado(s=>({...s,cargando:true,error:""}));
    try{
      const XLSX=await import("xlsx");
      const buf=await file.arrayBuffer();
      recibir(leerXlsx(buf,PLAN,XLSX),`Archivo ${file.name}`);
    }catch(e){setEstado(s=>({...s,cargando:false,error:e.message||String(e)}));}
  };

  // Al entrar: si la copia tiene más de 10 minutos, se lee de nuevo de Google
  useEffect(()=>{
    const d=leerCopia(fuente.id);setDatos(d);
    if(!d||!d.base.control||Date.now()-new Date(d.leido).getTime()>600000)actualizar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[fuente.id]);

  // Período elegido → desde/hasta
  const rango=useMemo(()=>{
    if(!datos)return null;
    const meses=[...new Set(datos.base.movs.map(m=>m.mes))].sort();
    const ult=meses[meses.length-1];
    const ini=fuente.inicioEjercicio||1;
    const [y,m]=ult.split("-").map(Number);
    // El último mes con datos sólo cuenta como cerrado si tiene más de una semana cargada
    const diasUlt=Math.max(...datos.base.movs.filter(x=>x.mes===ult).map(x=>+x.fecha.slice(8,10)));
    const cierre=diasUlt>=7?ult:sumarMeses(ult,-1);
    if(periodo.tipo==="mes"){const k=periodo.mes||cierre;return{desde:k,hasta:k,meses,etiqueta:mesLargo(k)};}
    if(periodo.tipo==="12m")return{desde:sumarMeses(cierre,-11),hasta:cierre,meses,etiqueta:"Últimos 12 meses"};
    if(periodo.tipo==="anio"){const yy=+cierre.slice(0,4);return{desde:`${yy}-01`,hasta:cierre,meses,etiqueta:`Año ${yy}`};}
    // ejercicio: el último ejercicio cerrado o en curso que termina en el cierre
    let yi=+cierre.slice(0,4);if(+cierre.slice(5,7)<ini)yi--;
    const desde=`${yi}-${String(ini).padStart(2,"0")}`;
    const fin=sumarMeses(desde,11);
    return{desde,hasta:fin<cierre?fin:cierre,meses,etiqueta:`Ejercicio ${mesCorto(desde)} a ${mesCorto(fin<cierre?fin:cierre)}`};
  },[datos,periodo,fuente.inicioEjercicio]);

  const R=useMemo(()=>datos&&rango?calcular(datos.base,PLAN,{desde:rango.desde,hasta:rango.hasta,manual:{...fuente.manual,bancos:fuente.manual?.bancos||[]},tc:fuente.tc}):null,[datos,rango,fuente.manual,fuente.tc]);

  // ── estilos base
  const card={background:C.card,border:`1px solid ${C.border}`,borderRadius:12,boxShadow:SH.sm,padding:isMobile?14:18};
  const h2={fontSize:13,fontWeight:700,color:C.navy,fontFamily:F,margin:"0 0 12px",letterSpacing:.2};
  const tabs=[["resumen","Resumen"],["resultados","Resultados"],["balance","Balance"],["flujo","Flujo de caja"],["obras","Obras"],["revision","Revisión"],["movimientos","Movimientos"],["fuente","Fuente"]];

  return<div style={{padding:isMobile?"14px 12px 40px":"22px 26px 48px",fontFamily:F,color:C.navy,maxWidth:1320,margin:"0 auto"}}>
    {/* Encabezado */}
    <div style={{display:"flex",alignItems:"flex-end",gap:14,flexWrap:"wrap",marginBottom:14}}>
      <div style={{flex:"1 1 260px",minWidth:0}}>
        <div style={{fontSize:11,fontWeight:700,letterSpacing:1.4,color:C.accentInk,textTransform:"uppercase"}}>Contabilidad</div>
        <div style={{display:"flex",alignItems:"center",gap:10,flexWrap:"wrap"}}>
          <h1 style={{fontSize:isMobile?22:26,margin:"2px 0 0",fontWeight:800,letterSpacing:-.4,color:C.navy}}>{fuente.nombre}</h1>
          {contab.fuentes.length>1&&<select value={contab.activa} onChange={e=>{const v=e.target.value;setConfig(c=>({...c,contab:{...(c.contab||CONTAB_DEFAULT),activa:v}}));}} style={selSt(C,F)}>
            {contab.fuentes.map(f=><option key={f.id} value={f.id}>{f.nombre}</option>)}
          </select>}
        </div>
        <EstadoDatos datos={datos} estado={estado} C={C} F={F}/>
      </div>
      <div style={{display:"flex",gap:6,flexWrap:"wrap",alignItems:"center"}}>
        {[["ejercicio","Ejercicio"],["12m","12 meses"],["anio","Año"],["mes","Mes"]].map(([k,l])=>
          <button key={k} onClick={()=>setPeriodo(p=>({...p,tipo:k}))} style={chip(C,F,periodo.tipo===k)}>{l}</button>)}
        {periodo.tipo==="mes"&&rango&&<select value={periodo.mes||rango.hasta} onChange={e=>setPeriodo({tipo:"mes",mes:e.target.value})} style={selSt(C,F)}>
          {[...rango.meses].reverse().map(k=><option key={k} value={k}>{mesLargo(k)}</option>)}
        </select>}
        <button onClick={()=>actualizar()} disabled={estado.cargando} style={{...btn(C,F,true),opacity:estado.cargando?.6:1}}>{estado.cargando?"Leyendo…":"↻ Actualizar"}</button>
      </div>
    </div>

    {R&&R.control.hay&&(R.control.fallas.length===0&&R.control.descartadas.length===0
      ?<div style={{display:"inline-flex",alignItems:"center",gap:6,fontSize:12,color:C.okInk,background:C.okBg,border:`1px solid ${C.okBorder}`,borderRadius:8,padding:"5px 10px",marginBottom:14}}>✔ Cierra con el TABLERO de la planilla: {R.control.filas.length} meses, mismos cobros, pagos y cantidad de movimientos</div>
      :<div style={{background:C.redBg,border:`1px solid ${C.redBorder}`,color:C.redInk,borderRadius:10,padding:"12px 14px",fontSize:13,marginBottom:14,lineHeight:1.5}}>
        <b>Los totales no cierran con la planilla.</b> {R.control.fallas.length>0&&`En ${R.control.fallas.length} mes(es) lo leído no coincide con el TABLERO (${R.control.fallas.map(c=>mesCorto(c.mes)).join(", ")}). `}{R.control.descartadas.length>0&&`${R.control.descartadas.length} filas con importe no se pudieron leer. `}No uses estos números hasta revisarlo.
        <button onClick={()=>setTab("flujo")} style={{...btn(C,F),marginLeft:8,padding:"4px 10px"}}>Ver el control</button>
      </div>)}
    {estado.error&&<div style={{background:C.redBg,border:`1px solid ${C.redBorder}`,color:C.redInk,borderRadius:10,padding:"12px 14px",fontSize:13,marginBottom:14,lineHeight:1.5}}>
      <b>No se pudo leer la planilla.</b> {estado.error}
      <div style={{marginTop:8,display:"flex",gap:8,flexWrap:"wrap"}}>
        <button onClick={()=>refArchivo.current?.click()} style={btn(C,F)}>Subir el .xlsx descargado</button>
        <button onClick={()=>setTab("fuente")} style={btn(C,F)}>Cómo conectar Google</button>
        {datos&&<span style={{alignSelf:"center",fontSize:12}}>Se muestra la última copia leída.</span>}
      </div>
    </div>}
    <input ref={refArchivo} type="file" accept=".xlsx,.xls" style={{display:"none"}} onChange={e=>{subir(e.target.files?.[0]);e.target.value="";}}/>

    {/* Pestañas */}
    <div style={{display:"flex",gap:2,borderBottom:`1px solid ${C.border}`,marginBottom:18,overflowX:"auto",scrollbarWidth:"none"}}>
      {tabs.map(([k,l])=><button key={k} onClick={()=>setTab(k)} style={{background:"transparent",border:"none",borderBottom:`2px solid ${tab===k?C.blue:"transparent"}`,color:tab===k?C.blueTxt:C.gray,fontWeight:tab===k?700:500,fontSize:13.5,padding:"9px 12px",cursor:"pointer",fontFamily:F,whiteSpace:"nowrap",marginBottom:-1}}>{l}</button>)}
    </div>

    {!R&&tab!=="fuente"&&<div style={{...card,textAlign:"center",padding:40,color:C.gray}}>
      {estado.cargando?"Leyendo la planilla de Google…":<>Todavía no hay datos. <button onClick={()=>setTab("fuente")} style={{...btn(C,F,true),marginLeft:8}}>Conectar la planilla</button></>}
    </div>}

    {R&&tab==="resumen"&&<Resumen R={R} rango={rango} C={C} F={F} FN={FN} S={S} card={card} h2={h2} isMobile={isMobile} irA={setTab}/>}
    {R&&tab==="resultados"&&<Resultados R={R} rango={rango} C={C} F={F} FN={FN} S={S} card={card} h2={h2}/>}
    {R&&tab==="balance"&&<Balance R={R} fuente={fuente} updFuente={updFuente} C={C} F={F} FN={FN} card={card} h2={h2} isMobile={isMobile}/>}
    {R&&tab==="flujo"&&<Flujo R={R} C={C} F={F} FN={FN} S={S} card={card} h2={h2}/>}
    {R&&tab==="obras"&&<Obras R={R} C={C} F={F} FN={FN} S={S} card={card} h2={h2}/>}
    {R&&tab==="revision"&&<Revision R={R} C={C} F={F} card={card} h2={h2}/>}
    {R&&tab==="movimientos"&&<Movimientos R={R} C={C} F={F} FN={FN} card={card}/>}
    {tab==="fuente"&&<Fuente fuente={fuente} updFuente={updFuente} actualizar={actualizar} subir={()=>refArchivo.current?.click()} C={C} F={F} FN={FN} card={card} h2={h2} estado={estado}/>}
  </div>;
}

// ─── piezas chicas ────────────────────────────────────────────────
const chip=(C,F,on)=>({fontSize:12.5,fontFamily:F,fontWeight:on?700:500,padding:"6px 12px",borderRadius:999,cursor:"pointer",border:`1px solid ${on?C.blue:C.border}`,background:on?C.tint:C.card,color:on?C.blueTxt:C.gray});
const btn=(C,F,prim)=>({fontSize:12.5,fontFamily:F,fontWeight:600,padding:"7px 13px",borderRadius:8,cursor:"pointer",border:`1px solid ${prim?C.blue:C.border}`,background:prim?C.blue:C.card,color:prim?"#fff":C.navy});
const selSt=(C,F)=>({fontSize:12.5,fontFamily:F,padding:"6px 8px",borderRadius:8,border:`1px solid ${C.border}`,background:C.card,color:C.navy});

function EstadoDatos({datos,estado,C,F}){
  if(!datos)return null;
  const d=new Date(datos.leido);
  const hace=Math.round((Date.now()-d)/60000);
  const cuando=hace<1?"recién":hace<60?`hace ${hace} min`:d.toLocaleString("es-UY",{day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"});
  const c=estado.copia;
  return<div style={{fontSize:12,color:C.gray,marginTop:4,display:"flex",gap:10,flexWrap:"wrap",alignItems:"center"}}>
    <span>Datos de <b style={{color:C.navy,fontWeight:600}}>{datos.origen}</b> · leídos {cuando} · {fmt(datos.base.movs.length)} movimientos</span>
    {c&&!c.ok&&<span style={{color:C.redTxt,fontWeight:600}}>⚠ Sin copia local ({c.error}): al recargar se vuelve a leer de Google</span>}
    {(datos.avisos||[]).map((a,i)=><span key={i} style={{color:C.warnTxt}}>⚠ {a}</span>)}
  </div>;
}

function Kpi({label,valor,sub,tono,C,F,FN,onClick}){
  const col=tono==="neg"?C.redTxt:tono==="pos"?C.okTxt:C.navy;
  return<div onClick={onClick} style={{background:C.card,border:`1px solid ${C.border}`,borderRadius:12,padding:"14px 16px",cursor:onClick?"pointer":"default",minWidth:0}}>
    <div style={{fontSize:11.5,color:C.gray,fontWeight:600,fontFamily:F}}>{label}</div>
    <div style={{fontSize:24,fontWeight:700,color:col,fontFamily:F,letterSpacing:-.5,marginTop:4,whiteSpace:"nowrap",fontVariantNumeric:"tabular-nums"}}>{valor}</div>
    {sub&&<div style={{fontSize:11.5,color:C.gray,marginTop:3,fontFamily:F}}>{sub}</div>}
  </div>;
}

function Leyenda({items,C,F}){
  return<div style={{display:"flex",gap:14,flexWrap:"wrap",fontSize:12,color:C.gray,fontFamily:F}}>
    {items.map(([c,l,tipo])=><span key={l} style={{display:"flex",alignItems:"center",gap:6}}>
      <span style={{width:tipo==="linea"?16:10,height:tipo==="linea"?2:10,borderRadius:tipo==="linea"?1:3,background:c}}/>{l}</span>)}
  </div>;
}

// ─── GRÁFICOS ─────────────────────────────────────────────────────
// Barras agrupadas por mes (dos series) con tooltip por mes.
function BarrasMes({filas,series,C,F,alto=220,formato=corto}){
  const [hov,setHov]=useState(null);
  const W=720,H=alto,mL=44,mR=8,mT=10,mB=26;
  const max=Math.max(1,...filas.flatMap(f=>series.map(s=>f[s.k]||0)));
  const paso=niceStep(max);const top=Math.ceil(max/paso)*paso;
  const y=(v)=>mT+(H-mT-mB)*(1-v/top);
  const bw=(W-mL-mR)/filas.length;
  const ancho=Math.min(18,(bw-10)/series.length);
  return<div style={{position:"relative"}}>
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{display:"block",overflow:"visible"}} role="img">
      {Array.from({length:Math.round(top/paso)+1},(_,i)=>i*paso).map(v=><g key={v}>
        <line x1={mL} x2={W-mR} y1={y(v)} y2={y(v)} stroke={C.borderSoft} strokeWidth={1}/>
        <text x={mL-6} y={y(v)+3.5} textAnchor="end" fontSize={10} fill={C.dim} fontFamily={F}>{corto(v)}</text>
      </g>)}
      {filas.map((f,i)=>{
        const x0=mL+i*bw+(bw-ancho*series.length-2*(series.length-1))/2;
        return<g key={f.mes} onMouseEnter={()=>setHov(i)} onMouseLeave={()=>setHov(null)}>
          <rect x={mL+i*bw} y={mT} width={bw} height={H-mT-mB} fill={hov===i?C.sunken:"transparent"}/>
          {series.map((s,j)=>{const v=f[s.k]||0;const yy=y(v);const h=Math.max(0,y(0)-yy);
            return<path key={s.k} d={barra(x0+j*(ancho+2),yy,ancho,h)} fill={s.c}/>;})}
          <text x={mL+i*bw+bw/2} y={H-8} textAnchor="middle" fontSize={10} fill={C.gray} fontFamily={F}>{mesCorto(f.mes)}</text>
        </g>;
      })}
    </svg>
    {hov!=null&&<Tip x={(mL+hov*bw+bw/2)/W} C={C} F={F} titulo={mesLargo(filas[hov].mes)}
      filas={series.map(s=>[s.c,s.l,formato(filas[hov][s.k]||0)]).concat(filas[hov].extra?[[null,filas[hov].extra[0],filas[hov].extra[1]]]:[])}/>}
  </div>;
}
// Barra con extremo de datos redondeado y base recta
function barra(x,y,w,h){const r=Math.min(4,h,w/2);if(h<=0)return"";return`M${x},${y+h}V${y+r}Q${x},${y} ${x+r},${y}H${x+w-r}Q${x+w},${y} ${x+w},${y+r}V${y+h}Z`;}
function niceStep(max){const raw=max/4;const p=Math.pow(10,Math.floor(Math.log10(raw)));const n=raw/p;return(n<=1?1:n<=2?2:n<=2.5?2.5:n<=5?5:10)*p;}

function Tip({x,titulo,filas,C,F}){
  return<div style={{position:"absolute",top:0,left:`${Math.min(82,Math.max(2,x*100-9))}%`,background:C.card,border:`1px solid ${C.borderStrong}`,borderRadius:8,padding:"8px 10px",fontSize:12,fontFamily:F,pointerEvents:"none",boxShadow:"0 4px 14px rgba(0,0,0,.14)",minWidth:150,zIndex:2}}>
    <div style={{fontWeight:700,color:C.navy,marginBottom:4}}>{titulo}</div>
    {filas.map(([c,l,v],i)=><div key={i} style={{display:"flex",alignItems:"center",gap:6,justifyContent:"space-between",color:C.gray,marginTop:2}}>
      <span style={{display:"flex",alignItems:"center",gap:6}}>{c&&<span style={{width:8,height:8,borderRadius:2,background:c}}/>}{l}</span>
      <b style={{color:C.navy,fontVariantNumeric:"tabular-nums"}}>{v}</b></div>)}
  </div>;
}

// Línea de una serie con área y cruz de lectura; marca el cero si lo cruza.
function LineaMes({filas,k,color,C,F,alto=200,etiqueta}){
  const [hov,setHov]=useState(null);
  const W=720,H=alto,mL=48,mR=10,mT=12,mB=26;
  const vals=filas.map(f=>f[k]);
  const lo=Math.min(0,...vals),hi=Math.max(0,...vals);
  const paso=niceStep(Math.max(1,hi-lo));const top=Math.ceil(hi/paso)*paso,bot=Math.floor(lo/paso)*paso;
  const y=(v)=>mT+(H-mT-mB)*(top-v)/((top-bot)||1);
  const x=(i)=>mL+(W-mL-mR)*(filas.length===1?.5:i/(filas.length-1));
  const d=vals.map((v,i)=>`${i?"L":"M"}${x(i)},${y(v)}`).join("");
  const area=`${d}L${x(vals.length-1)},${y(0)}L${x(0)},${y(0)}Z`;
  const ticks=[];for(let v=bot;v<=top+1e-9;v+=paso)ticks.push(v);
  return<div style={{position:"relative"}}>
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{display:"block",overflow:"visible"}}
      onMouseMove={e=>{const r=e.currentTarget.getBoundingClientRect();const px=(e.clientX-r.left)/r.width*W;const i=Math.round((px-mL)/((W-mL-mR)/Math.max(1,filas.length-1)));setHov(Math.max(0,Math.min(filas.length-1,i)));}}
      onMouseLeave={()=>setHov(null)}>
      {ticks.map(v=><g key={v}><line x1={mL} x2={W-mR} y1={y(v)} y2={y(v)} stroke={v===0?C.borderStrong:C.borderSoft} strokeWidth={1}/>
        <text x={mL-6} y={y(v)+3.5} textAnchor="end" fontSize={10} fill={C.dim} fontFamily={F}>{corto(v)}</text></g>)}
      <path d={area} fill={color} opacity={.12}/>
      <path d={d} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round"/>
      {filas.map((f,i)=><text key={f.mes} x={x(i)} y={H-8} textAnchor="middle" fontSize={10} fill={C.gray} fontFamily={F}>{mesCorto(f.mes)}</text>)}
      {hov!=null&&<g><line x1={x(hov)} x2={x(hov)} y1={mT} y2={H-mB} stroke={C.borderStrong}/>
        <circle cx={x(hov)} cy={y(vals[hov])} r={4.5} fill={color} stroke={C.card} strokeWidth={2}/></g>}
      <circle cx={x(vals.length-1)} cy={y(vals[vals.length-1])} r={4} fill={color} stroke={C.card} strokeWidth={2}/>
    </svg>
    {hov!=null&&<Tip x={x(hov)/W} C={C} F={F} titulo={mesLargo(filas[hov].mes)} filas={[[color,etiqueta,usd(vals[hov])]]}/>}
  </div>;
}

// Barras horizontales de una sola magnitud (un solo tono)
function BarrasH({items,color,C,F,FN,total}){
  const max=Math.max(1,...items.map(i=>Math.abs(i.v)));
  return<div style={{display:"flex",flexDirection:"column",gap:9}}>
    {items.map(it=><div key={it.l} title={`${it.l}: ${usd(it.v)}`}>
      <div style={{display:"flex",justifyContent:"space-between",gap:10,fontSize:12.5,fontFamily:F,marginBottom:4}}>
        <span style={{color:C.navy,minWidth:0,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{it.l}</span>
        <span style={{color:C.gray,whiteSpace:"nowrap",fontVariantNumeric:"tabular-nums"}}><b style={{color:C.navy}}>{usd(it.v)}</b>{total?` · ${pct(it.v/total)}`:""}</span>
      </div>
      <div style={{height:8,background:C.sunken,borderRadius:4}}><div style={{height:8,width:`${Math.abs(it.v)/max*100}%`,background:it.c||color,borderRadius:4}}/></div>
    </div>)}
  </div>;
}

// ─── RESUMEN ──────────────────────────────────────────────────────
function Resumen({R,rango,C,F,FN,S,card,h2,isMobile,irA}){
  const {er,flujo,balance,cartera,calidad}=R;
  const netoFlujo=flujo.reduce((s,f)=>s+f.neto,0);
  const costos=R.cuentas.filter(c=>["COSTO","ADM","COM"].includes(c.grupo)).map(c=>({l:c.nombre,v:er.porCuenta[c.cod]||0})).filter(i=>i.v>0.5).sort((a,b)=>b.v-a.v);
  const totalCostos=costos.reduce((s,i)=>s+i.v,0);
  const altas=calidad.filter(c=>c.nivel==="alta");
  const filasMes=R.erMes.map((m,i)=>({mes:m.mes,a:flujo[i].cobros,b:flujo[i].salidas,extra:["Neto",usd(flujo[i].neto)]}));
  const grid=isMobile?"1fr 1fr":"repeat(6,minmax(0,1fr))";
  return<div style={{display:"flex",flexDirection:"column",gap:16}}>
    <div style={{fontSize:13,color:C.gray}}>{rango.etiqueta} · importes en US$ equivalentes (TC {fmt(R.tc,1)})</div>
    <div style={{display:"grid",gridTemplateColumns:grid,gap:10}}>
      <Kpi C={C} F={F} label="Ingresos cobrados" valor={usd(er.ventas)} sub={`${R.meses.length} ${R.meses.length===1?"mes":"meses"}`} onClick={()=>irA("resultados")}/>
      <Kpi C={C} F={F} label="Resultado bruto" valor={usd(er.bruto)} sub={`Margen ${pct(er.margenBruto)}`} tono={er.bruto<0?"neg":null} onClick={()=>irA("resultados")}/>
      <Kpi C={C} F={F} label="Resultado del período" valor={usd(er.resultado)} sub={`Operativo ${usd(er.operativo)}`} tono={er.resultado<0?"neg":"pos"} onClick={()=>irA("resultados")}/>
      <Kpi C={C} F={F} label="Flujo de caja neto" valor={usd(netoFlujo)} sub={netoFlujo<0?"Salió más de lo que entró":"Entró más de lo que salió"} tono={netoFlujo<0?"neg":"pos"} onClick={()=>irA("flujo")}/>
      <Kpi C={C} F={F} label="Falta cobrar en obras" valor={usd(cartera.faltaCobrarEnEjecucion)} sub={`${cartera.obrasEnEjecucion} obras en ejecución`} onClick={()=>irA("obras")}/>
      <Kpi C={C} F={F} label="Deuda con proveedores" valor={usd(balance.pasivo.proveedores)} sub={balance.pasivo.cajaChicaDescubierto>0?`+ caja chica en rojo ${usd(balance.pasivo.cajaChicaDescubierto)}`:"al último dato"} onClick={()=>irA("balance")}/>
    </div>
    <div style={{display:"grid",gridTemplateColumns:isMobile?"1fr":"minmax(0,1.65fr) minmax(0,1fr)",gap:16}}>
      <div style={card}>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:10,flexWrap:"wrap",marginBottom:10}}>
          <h2 style={{...h2,margin:0}}>Lo que entró y lo que salió, mes a mes</h2>
          <Leyenda C={C} F={F} items={[[S.s1,"Cobros"],[S.s2,"Pagos"]]}/>
        </div>
        <BarrasMes filas={filasMes} series={[{k:"a",l:"Cobros",c:S.s1},{k:"b",l:"Pagos",c:S.s2}]} C={C} F={F} formato={usd}/>
      </div>
      <div style={card}>
        <h2 style={h2}>En qué se va la plata</h2>
        <BarrasH items={costos.slice(0,7)} color={S.s1} C={C} F={F} FN={FN} total={totalCostos}/>
        {costos.length>7&&<div style={{fontSize:11.5,color:C.gray,marginTop:8}}>+ {costos.length-7} cuentas más · {usd(costos.slice(7).reduce((s,i)=>s+i.v,0))}</div>}
      </div>
    </div>
    <div style={{display:"grid",gridTemplateColumns:isMobile?"1fr":"minmax(0,1.65fr) minmax(0,1fr)",gap:16}}>
      <div style={card}>
        <h2 style={h2}>Caja acumulada del período</h2>
        <LineaMes filas={flujo} k="acumulado" color={S.s1} C={C} F={F} etiqueta="Acumulado"/>
        <div style={{fontSize:12,color:C.gray,marginTop:8,lineHeight:1.5}}>Suma de cobros menos pagos desde el primer mes del período. Si termina abajo de cero, la diferencia se pagó con plata que no aparece en la planilla (bancos, socios, préstamos).</div>
      </div>
      <div style={card}>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:10}}>
          <h2 style={{...h2,margin:0}}>Para revisar</h2>
          <button onClick={()=>irA("revision")} style={{...btn(C,F),padding:"4px 10px",fontSize:12}}>Ver todo</button>
        </div>
        <div style={{display:"flex",flexDirection:"column",gap:8}}>
          {altas.slice(0,5).map(c=><div key={c.titulo} style={{display:"flex",gap:10,alignItems:"flex-start",fontSize:12.5}}>
            <span style={{flexShrink:0,marginTop:1,fontSize:10,fontWeight:700,color:C.redInk,background:C.redBg,border:`1px solid ${C.redBorder}`,borderRadius:4,padding:"1px 6px"}}>ALTA</span>
            <span style={{color:C.navy,lineHeight:1.4}}>{c.titulo}{c.monto>0&&<span style={{color:C.gray}}> · {usd(c.monto)}</span>}</span>
          </div>)}
        </div>
      </div>
    </div>
  </div>;
}

// ─── RESULTADOS ───────────────────────────────────────────────────
function Resultados({R,rango,C,F,FN,S,card,h2}){
  const [abierto,setAbierto]=useState(false);
  const {er,cuentas,grupos}=R;
  const v=(cod)=>er.porCuenta[cod]||0;
  const linea=(t,val,o={})=><tr key={t+(o.cod||"")} style={{background:o.tot?C.sunken:"transparent"}}>
    <td style={{padding:o.tot?"9px 10px":"6px 10px 6px 24px",fontWeight:o.tot?700:400,color:C.navy,fontSize:o.fuerte?14:13}}>{t}{o.cod&&<span style={{color:C.dim,fontFamily:FN,fontSize:11,marginLeft:8}}>{o.cod}</span>}</td>
    <td style={{padding:"6px 10px",textAlign:"right",fontVariantNumeric:"tabular-nums",fontWeight:o.tot?700:400,color:val<0&&o.tot?C.redTxt:C.navy,borderTop:o.tot?`1px solid ${C.borderStrong}`:"none",borderBottom:o.fuerte?`3px double ${C.borderStrong}`:"none",whiteSpace:"nowrap",fontSize:o.fuerte?14:13}}>{val<0?`(${fmt(-val)})`:fmt(val)}</td>
    <td style={{padding:"6px 10px",textAlign:"right",color:C.gray,fontSize:12,fontVariantNumeric:"tabular-nums"}}>{er.ventas?pct(val/er.ventas):""}</td>
  </tr>;
  const sec=(t)=><tr key={t}><td colSpan={3} style={{padding:"14px 10px 4px",fontSize:11,fontWeight:700,letterSpacing:1,color:C.accentInk,textTransform:"uppercase"}}>{t}</td></tr>;
  const bloque=(g,signo)=>cuentas.filter(c=>c.grupo===g&&Math.abs(v(c.cod))>0.5).map(c=>linea(c.nombre,signo*v(c.cod),{cod:c.cod}));
  return<div style={{display:"flex",flexDirection:"column",gap:16}}>
    <div style={card}>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"baseline",flexWrap:"wrap",gap:8}}>
        <h2 style={h2}>Estado de resultados · {rango.etiqueta}</h2>
        <span style={{fontSize:12,color:C.gray}}>US$ eq. · ingresos por lo cobrado, compras por factura</span>
      </div>
      <div style={{overflowX:"auto"}}><table style={{width:"100%",borderCollapse:"collapse",fontFamily:F,minWidth:460}}>
        <tbody>
          {sec(grupos.ING)}{bloque("ING",1)}{linea("Total ingresos",er.ventas,{tot:1})}
          {sec(grupos.COSTO)}{bloque("COSTO",-1)}{linea("Total costo de producción",-er.costo,{tot:1})}
          {linea("RESULTADO BRUTO",er.bruto,{tot:1,fuerte:1})}
          {sec(grupos.ADM)}{bloque("ADM",-1)}{sec(grupos.COM)}{bloque("COM",-1)}
          {linea("RESULTADO OPERATIVO",er.operativo,{tot:1,fuerte:1})}
          {sec(grupos.IMP)}{bloque("IMP",-1)}
          {linea("Resultado antes de ajustes",er.antesAjustes,{tot:1})}
          {sec(grupos.EXT)}{bloque("EXT",-1)}
          {linea("RESULTADO DEL PERÍODO",er.resultado,{tot:1,fuerte:1})}
        </tbody>
      </table></div>
    </div>
    <div style={card}>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:10,flexWrap:"wrap",marginBottom:10}}>
        <h2 style={{...h2,margin:0}}>Ventas y costo de producción por mes</h2>
        <Leyenda C={C} F={F} items={[[S.s1,"Ingresos"],[S.s2,"Costo de producción"]]}/>
      </div>
      <BarrasMes filas={R.erMes.map(m=>({mes:m.mes,a:m.ventas,b:m.costo,extra:["Resultado del mes",usd(m.resultado)]}))} series={[{k:"a",l:"Ingresos",c:S.s1},{k:"b",l:"Costo de producción",c:S.s2}]} C={C} F={F} formato={usd}/>
      <button onClick={()=>setAbierto(a=>!a)} style={{...btn(C,F),marginTop:12}}>{abierto?"Ocultar":"Ver"} la tabla mes a mes</button>
      {abierto&&<div style={{overflowX:"auto",marginTop:12}}><table style={{borderCollapse:"collapse",fontSize:12,fontFamily:F,width:"100%"}}>
        <thead><tr><th style={th(C)}>Cuenta</th>{R.erMes.map(m=><th key={m.mes} style={{...th(C),textAlign:"right"}}>{mesCorto(m.mes)}</th>)}</tr></thead>
        <tbody>
          {cuentas.filter(c=>Math.abs(v(c.cod))>0.5).map(c=><tr key={c.cod}><td style={td(C)}>{c.nombre}</td>{R.erMes.map(m=><td key={m.mes} style={{...td(C),textAlign:"right",fontVariantNumeric:"tabular-nums"}}>{m.porCuenta[c.cod]?fmt(m.porCuenta[c.cod]):"–"}</td>)}</tr>)}
          <tr><td style={{...td(C),fontWeight:700}}>Resultado</td>{R.erMes.map(m=><td key={m.mes} style={{...td(C),textAlign:"right",fontWeight:700,color:m.resultado<0?C.redTxt:C.navy}}>{fmt(m.resultado)}</td>)}</tr>
        </tbody></table></div>}
    </div>
  </div>;
}
const th=(C)=>({textAlign:"left",padding:"7px 8px",borderBottom:`1px solid ${C.borderStrong}`,color:C.gray,fontWeight:600,fontSize:11.5,whiteSpace:"nowrap",position:"sticky",top:0,background:C.card});
const td=(C)=>({padding:"6px 8px",borderBottom:`1px solid ${C.borderSoft}`,color:C.navy,whiteSpace:"nowrap"});

// ─── BALANCE ──────────────────────────────────────────────────────
function Balance({R,fuente,updFuente,C,F,FN,card,h2,isMobile}){
  const {balance:b}=R;const a=b.activo,p=b.pasivo;
  const manual=fuente.manual||{};
  const setM=(k,val)=>updFuente(f=>({...f,manual:{...(f.manual||{}),[k]:val===""?null:val}}));
  const setBanco=(i,val)=>updFuente(f=>{const bs=[...((f.manual||{}).bancos||[])];bs[i]={...bs[i],saldo:val===""?null:val};return{...f,manual:{...(f.manual||{}),bancos:bs}};});
  const In=({v,on})=><input type="number" defaultValue={v??""} placeholder="completar" onBlur={e=>on(e.target.value)}
    style={{width:110,textAlign:"right",fontFamily:F,fontSize:12.5,padding:"4px 6px",borderRadius:6,border:`1px solid ${v==null?C.warnBorder:C.border}`,background:v==null?C.warnBg:C.card,color:C.navy}}/>;
  const fila=(t,val,o={})=><div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:10,padding:o.tot?"9px 10px":"6px 10px 6px 18px",background:o.tot?C.sunken:"transparent",borderTop:o.tot?`1px solid ${C.borderStrong}`:"none",fontWeight:o.tot?700:400,fontSize:13}}>
    <span style={{color:C.navy}}>{t}{o.nota&&<span style={{display:"block",fontSize:11,color:C.gray,fontWeight:400}}>{o.nota}</span>}</span>
    {o.input||<span style={{fontVariantNumeric:"tabular-nums",color:val<0?C.redTxt:C.navy,whiteSpace:"nowrap"}}>{usd(val)}</span>}
  </div>;
  const tit=(t)=><div style={{fontSize:11,fontWeight:700,letterSpacing:1,color:C.accentInk,textTransform:"uppercase",padding:"12px 10px 4px"}}>{t}</div>;
  return<div style={{display:"flex",flexDirection:"column",gap:16}}>
    {b.pendientes.length>0&&<div style={{background:C.warnBg,border:`1px solid ${C.warnBorder}`,color:C.warnInk,borderRadius:10,padding:"11px 14px",fontSize:12.5,lineHeight:1.5}}>
      <b>Faltan {b.pendientes.length} saldos que la planilla no tiene.</b> Mientras estén vacíos se toman como cero y el patrimonio no es real. Completalos acá (celdas amarillas): se guardan con la configuración de Obligo.
    </div>}
    <div style={{display:"grid",gridTemplateColumns:isMobile?"1fr":"1fr 1fr",gap:16,alignItems:"start"}}>
      <div style={card}>
        <h2 style={h2}>Activo</h2>
        {tit("Activo corriente")}
        {(manual.bancos||[]).map((bc,i)=><div key={bc.nombre}>{fila(bc.nombre,0,{input:<In v={bc.saldo} on={v=>setBanco(i,v)}/>})}</div>)}
        {fila("Caja chica",a.cajaChica,{nota:"Hoja CAJA CHICA"})}
        {fila("Créditos por obras terminadas",a.creditos,{nota:`${R.cartera.terminadasQueDeben} obras terminadas que deben`})}
        {fila("Anticipos a proveedores",a.anticiposProv,{nota:"Proveedores con saldo a favor"})}
        {fila("Inventario de materiales",0,{input:<In v={manual.inventario} on={v=>setM("inventario",v)}/>})}
        {fila("Total activo corriente",a.corriente,{tot:1})}
        {tit("Activo no corriente")}
        {fila("Bienes de uso (neto)",0,{input:<In v={manual.bienesUso} on={v=>setM("bienesUso",v)}/>,nota:"Máquinas, herramientas, vehículos"})}
        {fila("TOTAL ACTIVO",a.total,{tot:1})}
      </div>
      <div style={card}>
        <h2 style={h2}>Pasivo y patrimonio</h2>
        {tit("Pasivo corriente")}
        {fila("Proveedores",p.proveedores,{nota:"Saldos de la hoja PROVEEDORES"})}
        {p.cajaChicaDescubierto>0&&fila("Caja chica a reponer",p.cajaChicaDescubierto,{nota:"Gastos de caja chica mayores a lo repuesto"})}
        {fila("Sueldos a pagar",0,{input:<In v={manual.sueldosAPagar} on={v=>setM("sueldosAPagar",v)}/>})}
        {fila("BPS / DGI / BSE a pagar",0,{input:<In v={manual.tributosAPagar} on={v=>setM("tributosAPagar",v)}/>})}
        {fila("Otros pasivos (aguinaldo, licencia, socios)",0,{input:<In v={manual.otrosPasivos} on={v=>setM("otrosPasivos",v)}/>})}
        {fila("Total pasivo corriente",p.corriente,{tot:1})}
        {tit("Pasivo no corriente")}
        {fila("Préstamos",0,{input:<In v={manual.prestamos} on={v=>setM("prestamos",v)}/>})}
        {fila("TOTAL PASIVO",p.total,{tot:1})}
        {tit("Patrimonio")}
        {fila("Resultado del período",b.resultadoEjercicio)}
        {fila("Capital y resultados anteriores",b.capitalYAnteriores,{nota:"Por diferencia: no hay balance de apertura"})}
        {fila("TOTAL PATRIMONIO",b.pn,{tot:1})}
      </div>
    </div>
    <div style={{display:"grid",gridTemplateColumns:isMobile?"1fr 1fr":"repeat(3,1fr)",gap:10}}>
      <Kpi C={C} F={F} label="Liquidez corriente" valor={b.liquidez==null?"—":fmt(b.liquidez,2)} sub="Activo corriente / pasivo corriente" tono={b.liquidez!=null&&b.liquidez<1?"neg":null}/>
      <Kpi C={C} F={F} label="Capital de trabajo" valor={usd(a.corriente-p.corriente)} tono={a.corriente-p.corriente<0?"neg":null}/>
      <Kpi C={C} F={F} label="Saldos a completar" valor={String(b.pendientes.length)} sub={b.pendientes.slice(0,3).join(" · ")}/>
    </div>
  </div>;
}

// ─── FLUJO ────────────────────────────────────────────────────────
function Flujo({R,C,F,FN,S,card,h2}){
  const {flujo,cobrosPorMedio,control}=R;
  const lineas=Object.keys(flujo[0]?.pagos||{});
  const tot=(fn)=>flujo.reduce((s,f)=>s+fn(f),0);
  const medios=Object.entries(cobrosPorMedio).map(([l,v])=>({l,v})).sort((a,b)=>b.v-a.v);
  const totCob=medios.reduce((s,m)=>s+m.v,0);
  return<div style={{display:"flex",flexDirection:"column",gap:16}}>
    <div style={card}>
      <h2 style={h2}>Flujo de efectivo (método directo)</h2>
      <div style={{overflowX:"auto"}}><table style={{borderCollapse:"collapse",fontSize:12.5,fontFamily:F,width:"100%",minWidth:760}}>
        <thead><tr><th style={th(C)}>Concepto</th>{flujo.map(f=><th key={f.mes} style={{...th(C),textAlign:"right"}}>{mesCorto(f.mes)}</th>)}<th style={{...th(C),textAlign:"right"}}>Total</th></tr></thead>
        <tbody>
          <tr><td style={{...td(C),fontWeight:700}}>Cobros a clientes</td>{flujo.map(f=><td key={f.mes} style={{...td(C),textAlign:"right"}}>{fmt(f.cobros)}</td>)}<td style={{...td(C),textAlign:"right",fontWeight:700}}>{fmt(tot(f=>f.cobros))}</td></tr>
          {lineas.map(l=><tr key={l}><td style={td(C)}>(–) {l}</td>{flujo.map(f=><td key={f.mes} style={{...td(C),textAlign:"right",color:C.gray}}>{f.pagos[l]?`(${fmt(f.pagos[l])})`:"–"}</td>)}<td style={{...td(C),textAlign:"right"}}>({fmt(tot(f=>f.pagos[l]||0))})</td></tr>)}
          <tr style={{background:C.sunken}}><td style={{...td(C),fontWeight:700}}>Flujo neto</td>{flujo.map(f=><td key={f.mes} style={{...td(C),textAlign:"right",fontWeight:700,color:f.neto<0?C.redTxt:C.okTxt}}>{fmt(f.neto)}</td>)}<td style={{...td(C),textAlign:"right",fontWeight:700,color:tot(f=>f.neto)<0?C.redTxt:C.okTxt}}>{fmt(tot(f=>f.neto))}</td></tr>
          <tr><td style={{...td(C),color:C.gray}}>Acumulado</td>{flujo.map(f=><td key={f.mes} style={{...td(C),textAlign:"right",color:C.gray}}>{fmt(f.acumulado)}</td>)}<td style={td(C)}/></tr>
        </tbody></table></div>
    </div>
    {control.hay&&<div style={card}>
      <h2 style={h2}>Control contra el TABLERO de la planilla</h2>
      <div style={{fontSize:12,color:C.gray,marginBottom:10}}>Lo que leyó Obligo comparado con lo que calcula la propia planilla, mes a mes (todos los meses cargados). Tiene que coincidir siempre.</div>
      <div style={{overflowX:"auto"}}><table style={{borderCollapse:"collapse",fontSize:12.5,fontFamily:F,width:"100%",minWidth:640}}>
        <thead><tr>{["Mes","Entró (planilla)","Entró (Obligo)","Salió (planilla)","Salió (Obligo)","Movimientos","" ].map((h,i)=><th key={i} style={{...th(C),textAlign:i&&i<6?"right":"left"}}>{h}</th>)}</tr></thead>
        <tbody>{control.filas.map(c=><tr key={c.mes} style={{background:c.ok?"transparent":C.redBg}}>
          <td style={td(C)}>{mesLargo(c.mes)}</td>
          <td style={{...td(C),textAlign:"right"}}>{fmt(c.planilla.entro)}</td><td style={{...td(C),textAlign:"right"}}>{fmt(c.obligo.entro)}</td>
          <td style={{...td(C),textAlign:"right"}}>{fmt(c.planilla.salio)}</td><td style={{...td(C),textAlign:"right"}}>{fmt(c.obligo.salio)}</td>
          <td style={{...td(C),textAlign:"right"}}>{c.planilla.movimientos??"–"} / {c.obligo.movimientos}</td>
          <td style={{...td(C),fontWeight:700,color:c.ok?C.okTxt:C.redTxt}}>{c.ok?"✔ cierra":"✘ no cierra"}</td>
        </tr>)}</tbody></table></div>
      {control.descartadas.length>0&&<div style={{fontSize:12,color:C.redTxt,marginTop:8}}>Filas con importe que no se pudieron leer: {control.descartadas.slice(0,8).map(d=>`${d.fuente} fila ${d.fila+1} (${d.motivo})`).join(" · ")}</div>}
    </div>}
    <div style={{display:"grid",gridTemplateColumns:"minmax(0,1.65fr) minmax(0,1fr)",gap:16}}>
      <div style={card}><h2 style={h2}>Caja acumulada</h2><LineaMes filas={flujo} k="acumulado" color={S.s1} C={C} F={F} etiqueta="Acumulado"/></div>
      <div style={card}><h2 style={h2}>Cobros por medio</h2><BarrasH items={medios} color={S.s1} C={C} F={F} FN={FN} total={totCob}/></div>
    </div>
  </div>;
}

// ─── OBRAS ────────────────────────────────────────────────────────
function Obras({R,C,F,FN,S,card,h2}){
  const [filtro,setFiltro]=useState("ejec");
  const [orden,setOrden]=useState("margen");
  const {obras,cartera,residual}=R;
  const lista=obras.filter(o=>filtro==="todas"?true:filtro==="ejec"?/ejecuci/i.test(o.estado):filtro==="term"?/terminad/i.test(o.estado):filtro==="deben"?/terminad/i.test(o.estado)&&o.saldo>0.5:!o.cotizado&&!/hist/i.test(o.estado))
    .sort((a,b)=>orden==="margen"?(b.margenCotizado??-1e12)-(a.margenCotizado??-1e12):orden==="saldo"?b.saldo-a.saldo:b.cotizado-a.cotizado);
  const maxV=Math.max(1,...lista.map(o=>Math.max(o.cotizado,o.egresos,o.cobrado)));
  const costoTot=obras.reduce((s,o)=>s+o.egresos,0)+(residual?.egresos||0);
  return<div style={{display:"flex",flexDirection:"column",gap:16}}>
    <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(170px,1fr))",gap:10}}>
      <Kpi C={C} F={F} label="Cotizado en ejecución" valor={usd(cartera.cotizadoEnEjecucion)} sub={`${cartera.obrasEnEjecucion} obras`}/>
      <Kpi C={C} F={F} label="Cobrado de esas obras" valor={usd(cartera.cobradoEnEjecucion)} sub={pct(cartera.cobradoEnEjecucion/(cartera.cotizadoEnEjecucion||1))+" de lo cotizado"}/>
      <Kpi C={C} F={F} label="Falta cobrar" valor={usd(cartera.faltaCobrarEnEjecucion)}/>
      <Kpi C={C} F={F} label="Costos sin asignar a obra" valor={usd(residual?.egresos||0)} sub={`${pct((residual?.egresos||0)/(costoTot||1))} del costo total`} tono="neg"/>
    </div>
    <div style={card}>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:10,flexWrap:"wrap",marginBottom:12}}>
        <div style={{display:"flex",gap:6,flexWrap:"wrap"}}>
          {[["ejec","En ejecución"],["term","Terminadas"],["deben","Terminadas que deben"],["sincot","Sin cotizar"],["todas","Todas"]].map(([k,l])=><button key={k} onClick={()=>setFiltro(k)} style={chip(C,F,filtro===k)}>{l}</button>)}
        </div>
        <select value={orden} onChange={e=>setOrden(e.target.value)} style={selSt(C,F)}><option value="margen">Ordenar por margen</option><option value="cotizado">Por monto cotizado</option><option value="saldo">Por saldo a cobrar</option></select>
      </div>
      <Leyenda C={C} F={F} items={[[S.s1,"Cotizado"],[S.s3,"Cobrado"],[S.s2,"Costos directos"]]}/>
      <div style={{marginTop:10,display:"flex",flexDirection:"column"}}>
        {lista.length===0&&<div style={{color:C.gray,fontSize:13,padding:20,textAlign:"center"}}>No hay obras en este filtro.</div>}
        {lista.map(o=><div key={o.num+o.nombre} style={{display:"grid",gridTemplateColumns:"minmax(0,1.3fr) minmax(0,1.6fr) 96px",gap:12,alignItems:"center",padding:"9px 0",borderBottom:`1px solid ${C.borderSoft}`}}>
          <div style={{minWidth:0}}>
            <div style={{fontSize:13,fontWeight:600,color:C.navy,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{o.nombre}</div>
            <div style={{fontSize:11,color:C.gray}}>{o.estado}{o.saldo>0.5?` · debe ${usd(o.saldo)}`:""}{o.cotizado&&o.egresos>o.cotizado?" · costo supera lo cotizado":""}</div>
          </div>
          <div style={{display:"flex",flexDirection:"column",gap:2}} title={`Cotizado ${usd(o.cotizado)} · Cobrado ${usd(o.cobrado)} · Costos ${usd(o.egresos)}`}>
            {[[o.cotizado,S.s1],[o.cobrado,S.s3],[o.egresos,S.s2]].map(([v,c],i)=><div key={i} style={{height:6,width:`${Math.max(.5,v/maxV*100)}%`,background:v?c:"transparent",borderRadius:3}}/>)}
          </div>
          <div style={{textAlign:"right"}}>
            <div style={{fontSize:13,fontWeight:700,color:o.margenCotizado==null?C.dim:o.margenCotizado<0?C.redTxt:C.navy,fontVariantNumeric:"tabular-nums"}}>{o.margenCotizado==null?"sin cotizar":usd(o.margenCotizado)}</div>
            <div style={{fontSize:11,color:C.gray}}>{o.margenPct==null?"":`${pct(o.margenPct)} margen`}</div>
          </div>
        </div>)}
      </div>
      <div style={{fontSize:11.5,color:C.gray,marginTop:10}}>Margen = cotizado − costos directos cargados a la obra. Como la mayoría de los costos de taller no se asignan a ninguna obra, estos márgenes se ven mejores de lo que son.</div>
    </div>
  </div>;
}

// ─── REVISIÓN ─────────────────────────────────────────────────────
function Revision({R,C,F,card,h2}){
  const tono={alta:[C.redBg,C.redBorder,C.redInk,"ALTA"],media:[C.warnBg,C.warnBorder,C.warnInk,"MEDIA"],baja:[C.okBg,C.okBorder,C.okInk,"BAJA"]};
  const ord={alta:0,media:1,baja:2};
  const pr={1:tono.alta,2:tono.media,3:tono.baja};
  return<div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(340px,1fr))",gap:16,alignItems:"start"}}>
    <div style={card}>
      <h2 style={h2}>Hallazgos sobre los datos</h2>
      <div style={{display:"flex",flexDirection:"column",gap:12}}>
        {[...R.calidad].sort((a,b)=>ord[a.nivel]-ord[b.nivel]).map(c=>{const t=tono[c.nivel];return<div key={c.titulo} style={{display:"flex",gap:10}}>
          <span style={{flexShrink:0,alignSelf:"flex-start",fontSize:10,fontWeight:700,color:t[2],background:t[0],border:`1px solid ${t[1]}`,borderRadius:4,padding:"1px 6px",width:42,textAlign:"center"}}>{t[3]}</span>
          <div style={{fontSize:12.5,lineHeight:1.45}}>
            <div style={{fontWeight:600,color:C.navy}}>{c.titulo}{(c.cantidad>1||c.monto>0)&&<span style={{color:C.gray,fontWeight:400}}> · {c.cantidad>1?`${fmt(c.cantidad)} casos`:""}{c.cantidad>1&&c.monto>0?" · ":""}{c.monto>0?usd(c.monto):""}</span>}</div>
            <div style={{color:C.gray}}>{c.detalle}</div>
          </div>
        </div>;})}
      </div>
    </div>
    <div style={card}>
      <h2 style={h2}>Guía de mejoras · cuentas que faltan</h2>
      <div style={{display:"flex",flexDirection:"column",gap:12}}>
        {GUIA.map((g,i)=>{const t=pr[g.prioridad];return<details key={i} style={{borderBottom:`1px solid ${C.borderSoft}`,paddingBottom:10}}>
          <summary style={{cursor:"pointer",fontSize:13,fontWeight:600,color:C.navy,display:"flex",gap:8,alignItems:"center",listStyle:"none"}}>
            <span style={{fontSize:10,fontWeight:700,color:t[2],background:t[0],border:`1px solid ${t[1]}`,borderRadius:4,padding:"1px 6px"}}>P{g.prioridad}</span>
            <span style={{flex:1}}>{g.area}</span><span style={{fontSize:11,color:C.gray,fontWeight:400}}>{g.plazo}</span>
          </summary>
          <div style={{fontSize:12.5,lineHeight:1.5,marginTop:6,color:C.gray}}><b style={{color:C.navy}}>Qué falta:</b> {g.falta}</div>
          <div style={{fontSize:12.5,lineHeight:1.5,marginTop:4,color:C.gray}}><b style={{color:C.navy}}>Cómo:</b> {g.como}</div>
        </details>;})}
      </div>
    </div>
  </div>;
}

// ─── MOVIMIENTOS ──────────────────────────────────────────────────
function Movimientos({R,C,F,FN,card}){
  const [q,setQ]=useState("");const [cta,setCta]=useState("");const [n,setN]=useState(200);
  const nom=Object.fromEntries(R.cuentas.map(c=>[c.cod,c.nombre]));nom.PAGO_PROVEEDOR="Pago a proveedor";nom.NO_RESULTADO="Excluido";
  const lista=useMemo(()=>{const t=q.toLowerCase();return R.movs.filter(m=>(!cta||m.cuenta===cta)&&(!t||[m.tercero,m.concepto,m.proyecto,m.cat,m.centro].join(" ").toLowerCase().includes(t))).reverse();},[R.movs,q,cta]);
  const total=lista.reduce((s,m)=>s+(m.fuente==="ingresos"?m.usd:-m.usd),0);
  return<div style={card}>
    <div style={{display:"flex",gap:8,flexWrap:"wrap",marginBottom:12,alignItems:"center"}}>
      <input value={q} onChange={e=>setQ(e.target.value)} placeholder="Buscar proveedor, obra, concepto…" style={{...selSt(C,F),flex:"1 1 220px",padding:"7px 10px"}}/>
      <select value={cta} onChange={e=>setCta(e.target.value)} style={selSt(C,F)}><option value="">Todas las cuentas</option>{Object.entries(nom).map(([k,v])=><option key={k} value={k}>{k} · {v}</option>)}</select>
      <span style={{fontSize:12,color:C.gray}}>{fmt(lista.length)} movimientos · neto {usd(total)}</span>
    </div>
    <div style={{overflowX:"auto",maxHeight:560,overflowY:"auto"}}><table style={{borderCollapse:"collapse",fontSize:12,fontFamily:F,width:"100%",minWidth:820}}>
      <thead><tr>{["Fecha","Hoja","Cuenta","Tercero","Obra","Concepto","US$ eq."].map(h=><th key={h} style={{...th(C),textAlign:h==="US$ eq."?"right":"left"}}>{h}</th>)}</tr></thead>
      <tbody>{lista.slice(0,n).map((m,i)=><tr key={m.fuente+m.fila+"-"+i}>
        <td style={td(C)}>{m.fecha.split("-").reverse().join("/")}</td>
        <td style={{...td(C),color:C.gray}}>{m.fuente}</td>
        <td style={{...td(C),maxWidth:220,overflow:"hidden",textOverflow:"ellipsis"}} title={nom[m.cuenta]}><span style={{fontFamily:FN,color:C.dim,marginRight:6}}>{m.cuenta.length<5?m.cuenta:""}</span>{nom[m.cuenta]}</td>
        <td style={{...td(C),maxWidth:180,overflow:"hidden",textOverflow:"ellipsis"}}>{m.tercero}</td>
        <td style={{...td(C),maxWidth:180,overflow:"hidden",textOverflow:"ellipsis",color:C.gray}}>{m.proyecto}</td>
        <td style={{...td(C),maxWidth:240,overflow:"hidden",textOverflow:"ellipsis",color:C.gray}}>{m.concepto}</td>
        <td style={{...td(C),textAlign:"right",fontVariantNumeric:"tabular-nums",color:m.fuente==="ingresos"?C.okTxt:C.navy}}>{m.fuente==="ingresos"?"+":"−"}{fmt(Math.abs(m.usd))}</td>
      </tr>)}</tbody></table></div>
    {lista.length>n&&<button onClick={()=>setN(x=>x+300)} style={{...btn(C,F),marginTop:10}}>Mostrar más</button>}
  </div>;
}

// ─── FUENTE ───────────────────────────────────────────────────────
function Fuente({fuente,updFuente,actualizar,subir,C,F,FN,card,h2,estado}){
  const [txt,setTxt]=useState(fuente.sheetId||"");
  const campo={fontFamily:F,fontSize:13,padding:"8px 10px",borderRadius:8,border:`1px solid ${C.border}`,background:C.card,color:C.navy,width:"100%",boxSizing:"border-box"};
  const lab={fontSize:12,fontWeight:600,color:C.gray,marginBottom:5,display:"block"};
  return<div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(340px,1fr))",gap:16,alignItems:"start"}}>
    <div style={card}>
      <h2 style={h2}>Planilla de origen</h2>
      <label style={lab}>Nombre de la empresa</label>
      <input defaultValue={fuente.nombre} onBlur={e=>{const v=e.target.value.trim();if(v)updFuente(f=>({...f,nombre:v}));}} style={campo}/>
      <label style={{...lab,marginTop:12}}>Enlace o ID de la planilla de Google</label>
      <input value={txt} onChange={e=>setTxt(e.target.value)} onBlur={()=>{const id=idDePlanilla(txt);if(id)updFuente(f=>({...f,sheetId:id}));}} placeholder="https://docs.google.com/spreadsheets/d/…" style={{...campo,fontFamily:FN,fontSize:12}}/>
      {txt&&!idDePlanilla(txt)&&<div style={{fontSize:12,color:C.redTxt,marginTop:4}}>Eso no parece un enlace de Google Sheets.</div>}
      <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10,marginTop:12}}>
        <div><label style={lab}>Tipo de cambio $U / US$</label><input type="number" step="0.01" defaultValue={fuente.tc} onBlur={e=>{const v=parseFloat(e.target.value);if(v>0)updFuente(f=>({...f,tc:v}));}} style={campo}/></div>
        <div><label style={lab}>El ejercicio empieza en</label><select value={fuente.inicioEjercicio||1} onChange={e=>{const v=+e.target.value;updFuente(f=>({...f,inicioEjercicio:v}));}} style={campo}>
          {["Enero","Febrero","Marzo","Abril","Mayo","Junio","Julio","Agosto","Setiembre","Octubre","Noviembre","Diciembre"].map((m,i)=><option key={m} value={i+1}>{m}</option>)}</select></div>
      </div>
      <div style={{display:"flex",gap:8,marginTop:16,flexWrap:"wrap"}}>
        <button onClick={()=>{const id=idDePlanilla(txt);if(id)updFuente(f=>({...f,sheetId:id}));actualizar(id||undefined);}} disabled={estado.cargando} style={btn(C,F,true)}>{estado.cargando?"Leyendo…":"Leer ahora"}</button>
        <button onClick={subir} style={btn(C,F)}>Subir un .xlsx</button>
        {fuente.sheetId&&<a href={`https://docs.google.com/spreadsheets/d/${fuente.sheetId}/edit`} target="_blank" rel="noopener noreferrer" style={{...btn(C,F),textDecoration:"none"}}>Abrir la planilla ↗</a>}
      </div>
    </div>
    <div style={card}>
      <h2 style={h2}>Cómo se conecta</h2>
      <ol style={{fontSize:12.5,lineHeight:1.6,color:C.gray,paddingLeft:18,margin:0}}>
        <li>En la planilla: <b style={{color:C.navy}}>Compartir → Acceso general → Cualquier persona con el enlace → Lector</b>. Es lo que permite que Obligo la lea sin pedir usuario de Google. Quien tenga el enlace puede verla: no lo publiques.</li>
        <li>Obligo baja la planilla completa (aunque tenga filtros puestos) y comprueba que los totales cierren con el TABLERO.</li>
        <li>Pegá el enlace acá y tocá <b style={{color:C.navy}}>Leer ahora</b>. Desde ese momento cada vez que entrás a Contabilidad se leen los datos nuevos (y con ↻ Actualizar cuando quieras).</li>
        <li>Si preferís no compartirla: en Google, <b style={{color:C.navy}}>Archivo → Descargar → Microsoft Excel</b> y subí ese archivo.</li>
      </ol>
      <h2 style={{...h2,marginTop:18}}>Qué hojas lee</h2>
      <table style={{borderCollapse:"collapse",fontSize:12,width:"100%"}}><tbody>
        {Object.entries(PLAN.fuentes).map(([k,v])=><tr key={k}><td style={td(C)}>{v.hoja}</td><td style={{...td(C),fontFamily:FN,color:C.gray}}>{v.rango}</td><td style={{...td(C),color:C.gray,whiteSpace:"normal"}}>{v.columnas?Object.values(v.columnas).slice(0,4).join(", ")+"…":Object.values(v.etiquetas).join(", ")}</td></tr>)}
      </tbody></table>
      <div style={{fontSize:11.5,color:C.gray,marginTop:8,lineHeight:1.5}}>Las hojas, rangos, columnas y reglas de clasificación están en <span style={{fontFamily:FN}}>src/contab/plan.json</span>: otra empresa con otra planilla se conecta cambiando ese mapa, sin tocar las pantallas.</div>
    </div>
  </div>;
}
