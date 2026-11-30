// De dónde salen los datos de la contabilidad: la planilla de Google en vivo
// o una copia .xlsx subida a mano. Las dos salidas tienen la misma forma
// ({ingresos:[{encabezado:valor}], …, cajaChica:{saldoUYU,saldoUSD}}) para
// que el motor no sepa ni le importe de dónde vino.

export function idDePlanilla(texto){
  const s=String(texto||"").trim();
  const m=s.match(/\/d\/([\w-]{20,})/);
  if(m)return m[1];
  return /^[\w-]{20,}$/.test(s)?s:"";
}

const filaInicial=(rango)=>+(String(rango).match(/\d+/)||[1])[0];

// Los saldos de caja chica se buscan por su rótulo («SALDO UYU»), no por la
// celda: si alguien agrega una fila arriba, siguen apareciendo.
function saldosCaja(filas,etiquetas){
  const out={};
  for(const [k,et] of Object.entries(etiquetas)){
    const f=filas.find(f=>String(f[0]||"").trim().toUpperCase()===et.toUpperCase());
    out[k]=f?f[1]:0;
  }
  return out;
}

// ─── GOOGLE SHEETS ────────────────────────────────────────────────
// Se baja la planilla entera como .xlsx (export de Google) y se lee igual que
// un archivo subido a mano. NO se usa la API de consultas (gviz): esa devuelve
// sólo las filas visibles, y con un filtro puesto en una hoja (por ejemplo el
// del mes en INGRESOS) faltaban casi todos los cobros sin ningún aviso.
// Requiere que la planilla esté compartida como "Cualquier persona con el
// enlace · Lector".
export async function leerGoogle(sheetId,plan,XLSX){
  const url=`https://docs.google.com/spreadsheets/d/${sheetId}/export?format=xlsx`;
  let res;
  try{res=await fetch(url,{credentials:"omit"});}
  catch(e){throw new Error("Google no dejó bajar la planilla. Lo más común: no está compartida como «Cualquier persona con el enlace · Lector».");}
  if(!res.ok)throw new Error(`Google respondió ${res.status} al bajar la planilla (¿está compartida con el enlace?).`);
  const tipo=res.headers.get("content-type")||"";
  if(!/spreadsheet|octet-stream/.test(tipo))throw new Error("Google devolvió una página en vez de la planilla: compartila como «Cualquier persona con el enlace · Lector».");
  return leerXlsx(await res.arrayBuffer(),plan,XLSX);
}

// Totales que la propia planilla calcula mes a mes (hoja TABLERO): sirven para
// comprobar que lo leído cierra con la planilla.
const MESES_N={enero:1,febrero:2,marzo:3,abril:4,mayo:5,junio:6,julio:7,agosto:8,setiembre:9,septiembre:9,octubre:10,noviembre:11,diciembre:12};
function leerControl(wb,cfg,XLSX){
  if(!cfg)return null;
  const ws=wb.Sheets[cfg.hoja];if(!ws)return null;
  const filas=XLSX.utils.sheet_to_json(ws,{header:1,raw:true,defval:""});
  const norm=(v)=>String(v).trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"");
  for(let i=0;i<filas.length;i++){
    const f=filas[i].map(norm);
    const cMes=f.indexOf(norm(cfg.columnas.mes)),cE=f.indexOf(norm(cfg.columnas.entro)),cS=f.indexOf(norm(cfg.columnas.salio)),cN=f.indexOf(norm(cfg.columnas.movimientos||"-"));
    if(cMes<0||cE<0||cS<0)continue;
    const out=[];
    for(let j=i+1;j<filas.length;j++){
      const m=norm(filas[j][cMes]).match(/^([a-z]+)\s+(\d{4})/);
      if(!m||!MESES_N[m[1]])break;
      out.push({mes:`${m[2]}-${String(MESES_N[m[1]]).padStart(2,"0")}`,entro:+filas[j][cE]||0,salio:+filas[j][cS]||0,movimientos:cN>=0?+filas[j][cN]||0:null});
    }
    return out.length?out:null;
  }
  return null;
}

// ─── ARCHIVO XLSX ─────────────────────────────────────────────────
// XLSX se pasa desde afuera para que la librería se cargue sólo cuando hace falta.
export function leerXlsx(buffer,plan,XLSX){
  const wb=XLSX.read(buffer,{type:"array",cellDates:true});
  const F=plan.fuentes;const out={};const faltan=[];
  for(const k of ["ingresos","compras","egresos","proyectos","proveedores"]){
    const ws=wb.Sheets[F[k].hoja];
    if(!ws){faltan.push(F[k].hoja);out[k]=[];continue;}
    const filas=XLSX.utils.sheet_to_json(ws,{header:1,raw:true,defval:"",range:filaInicial(F[k].rango)-1});
    const enc=(filas[0]||[]).map(h=>String(h).trim());
    out[k]=filas.slice(1).map(f=>{const o={};enc.forEach((h,j)=>{if(h&&!(h in o))o[h]=f[j];});return o;});
  }
  const wc=wb.Sheets[F.cajaChica.hoja];
  out.cajaChica=saldosCaja(wc?XLSX.utils.sheet_to_json(wc,{header:1,raw:true,defval:"",range:F.cajaChica.rango}):[],F.cajaChica.etiquetas);
  out.control=leerControl(wb,F.control,XLSX);
  if(faltan.length===5)throw new Error("Este archivo no tiene las hojas de la planilla de gestión (INGRESOS, COMPRAS, EGRESOS…).");
  out.faltan=faltan;
  return out;
}
