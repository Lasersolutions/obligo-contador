// Motor contable de Obligo.
// Toma las hojas de la planilla de gestión de una empresa (ingresos, compras,
// egresos, proyectos, proveedores, caja chica), clasifica cada movimiento con
// las reglas de plan.json y arma los estados: resultados, situación
// patrimonial, flujo de efectivo, rentabilidad por obra y calidad de datos.
// No toca React ni el navegador: el mismo código corre en Node para verificar.

const MES_LARGO=["Enero","Febrero","Marzo","Abril","Mayo","Junio","Julio","Agosto","Setiembre","Octubre","Noviembre","Diciembre"];
const MES_CORTO=["Ene","Feb","Mar","Abr","May","Jun","Jul","Ago","Set","Oct","Nov","Dic"];
export const mesLargo=(k)=>{const[y,m]=k.split("-");return`${MES_LARGO[+m-1]} ${y}`;};
export const mesCorto=(k)=>{const[y,m]=k.split("-");return`${MES_CORTO[+m-1]}-${y.slice(2)}`;};
export const sumarMeses=(k,n)=>{const[y,m]=k.split("-").map(Number);const d=new Date(y,m-1+n,1);return`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}`;};
export function rangoMeses(desde,hasta){const out=[];let k=desde;while(k<=hasta&&out.length<240){out.push(k);k=sumarMeses(k,1);}return out;}

// ─── LECTURA DE VALORES ───────────────────────────────────────────
// Las fechas llegan de tres lados: Google ("Date(2025,8,15)"), el xlsx
// (Date o número de serie) o texto escrito a mano (15/09/2025).
export function aFecha(v){
  if(v==null||v==="")return null;
  if(v instanceof Date)return isNaN(v)?null:iso(v.getFullYear(),v.getMonth()+1,v.getDate());
  if(typeof v==="number"){if(v<20000||v>80000)return null;const d=new Date(Math.round((v-25569)*86400000));return iso(d.getUTCFullYear(),d.getUTCMonth()+1,d.getUTCDate());}
  const s=String(v).trim();
  let m=s.match(/^Date\((\d+),(\d+),(\d+)/);if(m)return iso(+m[1],+m[2]+1,+m[3]);
  m=s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);if(m)return iso(+m[1],+m[2],+m[3]);
  m=s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);if(m)return iso(+m[3]<100?2000+ +m[3]:+m[3],+m[2],+m[1]);
  return null;
}
const iso=(y,m,d)=>(y<1990||y>2100||m<1||m>12)?null:`${y}-${String(m).padStart(2,"0")}-${String(d).padStart(2,"0")}`;
export function aNum(v){
  if(v==null||v==="")return 0;
  if(typeof v==="number")return isFinite(v)?v:0;
  let s=String(v).replace(/[^\d,.\-]/g,"");
  if(s.includes(",")&&s.includes("."))s=s.lastIndexOf(",")>s.lastIndexOf(".")?s.replace(/\./g,"").replace(",","."):s.replace(/,/g,"");
  else if(s.includes(","))s=s.replace(",",".");
  const n=parseFloat(s);return isFinite(n)?n:0;
}
const txt=(v)=>v==null?"":String(v).trim();

// ─── CLASIFICACIÓN ────────────────────────────────────────────────
function cumple(regla,mov){
  if(!regla.si)return true;
  return Object.entries(regla.si).every(([campo,patron])=>new RegExp(patron,"i").test(mov[campo]||""));
}
export function clasificar(mov,plan){
  const r=(plan.reglas[mov.fuente]||[]).find(r=>cumple(r,mov));
  return r?{cuenta:r.cuenta,alerta:r.alerta||""}:{cuenta:"9.9",alerta:""};
}
function lineaFlujo(mov,plan){
  if(mov.fuente==="ingresos")return "Cobros a clientes";
  const r=(plan.flujo[mov.fuente]||[]).find(r=>cumple(r,mov));
  return r?r.linea:"Otros pagos y gastos directos";
}

// ─── NORMALIZACIÓN ────────────────────────────────────────────────
// crudo = { ingresos:[{encabezado:valor}], compras, egresos, proyectos, proveedores, cajaChica:{saldoUYU,saldoUSD} }
export function normalizar(crudo,plan){
  const movs=[];const descartadas=[];
  for(const fuente of ["ingresos","compras","egresos"]){
    const col=plan.fuentes[fuente].columnas;
    (crudo[fuente]||[]).forEach((f,i)=>{
      const fecha=aFecha(f[col.fecha]);
      const usd=aNum(f[col.usd]);
      if(!fecha||(!usd&&!aNum(f[col.importe]))){
        // Una fila con importe pero sin fecha legible no se puede perder en silencio
        if(aNum(f[col.importe])||usd)descartadas.push({fuente,fila:i,motivo:fecha?"sin importe":"fecha ilegible",valor:f[col.fecha],importe:aNum(f[col.importe])});
        return;
      }
      const mov={fuente,fila:i,fecha,mes:fecha.slice(0,7),usd};
      for(const [k,h] of Object.entries(col))if(!(k in mov))mov[k]=k==="importe"?aNum(f[h]):txt(f[h]);
      const c=clasificar(mov,plan);mov.cuenta=c.cuenta;mov.alerta=c.alerta;
      mov.flujo=lineaFlujo(mov,plan);
      movs.push(mov);
    });
  }
  movs.sort((a,b)=>a.fecha<b.fecha?-1:a.fecha>b.fecha?1:0);
  const cp=plan.fuentes.proyectos.columnas;
  const proyectos=(crudo.proyectos||[]).map(f=>({
    num:txt(f[cp.num]),nombre:txt(f[cp.nombre]),cliente:txt(f[cp.cliente]),estado:txt(f[cp.estado]),
    cotizado:aNum(f[cp.cotizado]),cobrado:aNum(f[cp.cobrado]),egresos:aNum(f[cp.egresos]),
    porCobrarCargado:f[cp.porCobrar]===""||f[cp.porCobrar]==null?null:aNum(f[cp.porCobrar]),
    factura:txt(f[cp.factura]),inicio:aFecha(f[cp.inicio]),
  })).filter(p=>p.nombre);
  const cv=plan.fuentes.proveedores.columnas;
  const proveedores=(crudo.proveedores||[]).map(f=>({nombre:txt(f[cv.nombre]),saldoUSD:aNum(f[cv.saldoUSD]),saldoUYU:aNum(f[cv.saldoUYU]),saldo:aNum(f[cv.saldo])})).filter(p=>p.nombre);
  const cc=crudo.cajaChica||{};
  return{movs,proyectos,proveedores,cajaChica:{saldoUYU:aNum(cc.saldoUYU),saldoUSD:aNum(cc.saldoUSD)},control:crudo.control||null,descartadas};
}

// Saldo de una obra: "Por cobrar" si está cargado; si no, cotizado − cobrado.
// En obras en ejecución un 0 cargado no cuenta (misma regla que la planilla).
export function saldoObra(p){
  const enEjec=/ejecuci/i.test(p.estado);
  if(p.porCobrarCargado!=null&&!(enEjec&&p.porCobrarCargado===0))return p.porCobrarCargado;
  return p.cotizado>0?p.cotizado-p.cobrado:0;
}
const esResidual=(p)=>/residual/i.test(p.nombre)||/^P?-?0+$/.test(p.num.replace(/\.0$/,""));

// ─── CÁLCULO ──────────────────────────────────────────────────────
// opts: { desde:'AAAA-MM', hasta:'AAAA-MM', manual:{...saldos que la planilla no tiene}, tc }
export function calcular(base,plan,opts={}){
  const {movs,proyectos,proveedores,cajaChica}=base;
  const manual=opts.manual||{};
  const tc=opts.tc||40.5;
  const mesesDatos=[...new Set(movs.map(m=>m.mes))].sort();
  const ultimoMes=mesesDatos[mesesDatos.length-1]||"";
  const hasta=opts.hasta||ultimoMes;
  const desde=opts.desde||sumarMeses(hasta,-11);
  const meses=rangoMeses(desde,hasta);
  const enRango=(m)=>m.mes>=desde&&m.mes<=hasta;
  const cuentas=plan.cuentas;
  const grupoDe=Object.fromEntries(cuentas.map(c=>[c.cod,c.grupo]));

  // Resultados por cuenta y por mes (devengado: compras por factura, no por pago)
  const porMes={};meses.forEach(k=>porMes[k]={});
  const porCuenta={};
  for(const m of movs){
    if(!enRango(m)||!grupoDe[m.cuenta])continue;
    porMes[m.mes][m.cuenta]=(porMes[m.mes][m.cuenta]||0)+m.usd;
    porCuenta[m.cuenta]=(porCuenta[m.cuenta]||0)+m.usd;
  }

  // Obras terminadas que todavía deben. Van al balance como crédito; en
  // resultados los ingresos se toman por lo cobrado (base percibido), porque la
  // planilla no tiene los saldos a cobrar al inicio del ejercicio.
  const obrasDeben=proyectos.filter(p=>/terminad/i.test(p.estado)&&saldoObra(p)>0.5);
  const creditos=obrasDeben.reduce((s,p)=>s+saldoObra(p),0);

  const grupoTot=(g)=>cuentas.filter(c=>c.grupo===g).reduce((s,c)=>s+(porCuenta[c.cod]||0),0);
  const ventas=grupoTot("ING");
  const costo=grupoTot("COSTO"),adm=grupoTot("ADM"),com=grupoTot("COM"),imp=grupoTot("IMP"),ext=grupoTot("EXT");
  const bruto=ventas-costo, operativo=bruto-adm-com, antesAjustes=operativo-imp, resultado=antesAjustes-ext;
  const er={ventas,costo,adm,com,imp,ext,bruto,operativo,antesAjustes,resultado,
    margenBruto:ventas?bruto/ventas:0,margenNeto:ventas?resultado/ventas:0,porCuenta};

  // Resultado mes a mes (sin el devengado de cierre, que no tiene mes)
  const erMes=meses.map(k=>{
    const pc=porMes[k];const g=(gr)=>cuentas.filter(c=>c.grupo===gr).reduce((s,c)=>s+(pc[c.cod]||0),0);
    const v=g("ING"),co=g("COSTO"),a=g("ADM")+g("COM"),i=g("IMP"),e=g("EXT");
    return{mes:k,ventas:v,costo:co,gastos:a,imp:i,ext:e,bruto:v-co,resultado:v-co-a-i-e,porCuenta:pc};
  });

  // Flujo de efectivo (método directo): lo que entró y salió de verdad
  const lineasFlujo=["Pagos a proveedores","Sueldos","Aportes e impuestos","Mano de obra tercerizada","Otros pagos y gastos directos"];
  let acum=0;
  const flujo=meses.map(k=>{
    const ms=movs.filter(m=>m.mes===k);
    const cobros=ms.filter(m=>m.fuente==="ingresos").reduce((s,m)=>s+m.usd,0);
    const pagos={};lineasFlujo.forEach(l=>pagos[l]=0);
    ms.filter(m=>m.fuente==="egresos").forEach(m=>{pagos[m.flujo]=(pagos[m.flujo]||0)+m.usd;});
    const salidas=Object.values(pagos).reduce((s,v)=>s+v,0);
    acum+=cobros-salidas;
    return{mes:k,cobros,pagos,salidas,neto:cobros-salidas,acumulado:acum};
  });
  const cobrosPorMedio={};
  movs.filter(m=>m.fuente==="ingresos"&&enRango(m)).forEach(m=>{const k=m.medio||"Sin medio";cobrosPorMedio[k]=(cobrosPorMedio[k]||0)+m.usd;});

  // Situación patrimonial al último dato
  const esCaja=(n)=>/caja chica/i.test(n);
  const provReales=proveedores.filter(p=>!esCaja(p.nombre));
  const deudaProv=provReales.filter(p=>p.saldo>0.5).reduce((s,p)=>s+p.saldo,0);
  const anticiposProv=provReales.filter(p=>p.saldo<-0.5).reduce((s,p)=>s-p.saldo,0);
  const cajaChicaUSD=cajaChica.saldoUSD+cajaChica.saldoUYU/tc;
  const val=(k)=>manual[k]==null||manual[k]===""?null:aNum(manual[k]);
  const bancos=(manual.bancos||[]).map(b=>({nombre:b.nombre,saldo:b.saldo==null||b.saldo===""?null:aNum(b.saldo)}));
  const disponibilidades=bancos.reduce((s,b)=>s+(b.saldo||0),0);
  const act={
    disponibilidades,cajaChica:Math.max(0,cajaChicaUSD),creditos,anticiposProv,
    bienesCambio:val("inventario")||0,bienesUso:val("bienesUso")||0,otrosActivos:val("otrosActivos")||0,
  };
  act.corriente=act.disponibilidades+act.cajaChica+act.creditos+act.anticiposProv+act.bienesCambio;
  act.noCorriente=act.bienesUso+act.otrosActivos;
  act.total=act.corriente+act.noCorriente;
  const pas={
    proveedores:deudaProv,cajaChicaDescubierto:Math.max(0,-cajaChicaUSD),
    sueldos:val("sueldosAPagar")||0,tributos:val("tributosAPagar")||0,prestamos:val("prestamos")||0,otrosPasivos:val("otrosPasivos")||0,
  };
  pas.corriente=pas.proveedores+pas.cajaChicaDescubierto+pas.sueldos+pas.tributos+pas.otrosPasivos;
  pas.noCorriente=pas.prestamos;
  pas.total=pas.corriente+pas.noCorriente;
  const pn=act.total-pas.total;
  const pendientes=[
    ...bancos.filter(b=>b.saldo==null).map(b=>`Saldo de ${b.nombre}`),
    ...[["inventario","Inventario de materiales"],["bienesUso","Bienes de uso (máquinas, herramientas, vehículos)"],["sueldosAPagar","Sueldos a pagar del último mes"],["tributosAPagar","BPS / DGI a pagar del último mes"],["prestamos","Préstamos y deudas financieras"]].filter(([k])=>val(k)==null).map(([,n])=>n),
  ];
  const balance={fecha:ultimoMes,activo:act,pasivo:pas,pn,resultadoEjercicio:resultado,
    capitalYAnteriores:pn-resultado,bancos,pendientes,
    liquidez:pas.corriente?act.corriente/pas.corriente:null};

  // Rentabilidad por obra
  const obras=proyectos.filter(p=>!esResidual(p)).map(p=>{
    const saldo=saldoObra(p);
    return{...p,saldo,margenReal:p.cobrado-p.egresos,margenCotizado:p.cotizado?p.cotizado-p.egresos:null,
      margenPct:p.cotizado?(p.cotizado-p.egresos)/p.cotizado:null};
  });
  const residual=proyectos.find(esResidual);
  const costoDirecto=obras.reduce((s,p)=>s+p.egresos,0);
  const costoResidual=residual?residual.egresos:0;
  const enEjecucion=obras.filter(p=>/ejecuci/i.test(p.estado));
  const cartera={
    obrasEnEjecucion:enEjecucion.length,
    cotizadoEnEjecucion:enEjecucion.reduce((s,p)=>s+p.cotizado,0),
    cobradoEnEjecucion:enEjecucion.reduce((s,p)=>s+p.cobrado,0),
    faltaCobrarEnEjecucion:enEjecucion.reduce((s,p)=>s+Math.max(0,saldoObra(p)),0),
    sinCotizar:obras.filter(p=>!p.cotizado&&!/hist/i.test(p.estado)).length,
    terminadasQueDeben:obrasDeben.length,creditos,
  };

  // Calidad de datos: lo que un auditor marcaría
  const calidad=[];
  const R=movs.filter(enRango);
  const add=(nivel,titulo,detalle,lista=[])=>calidad.push({nivel,titulo,detalle,cantidad:lista.length,monto:lista.reduce((s,m)=>s+Math.abs(m.usd||0),0)});
  const gastos=R.filter(m=>m.fuente!=="ingresos"&&m.cuenta!=="PAGO_PROVEEDOR");
  const ingR=R.filter(m=>m.fuente==="ingresos");
  add("alta","Cobros sin indicar si se facturaron","Sin la columna «Facturado» completa no se puede conciliar IVA ventas ni probar el ingreso ante DGI.",ingR.filter(m=>!m.facturado||/^no$/i.test(m.facturado)));
  add("alta","Compras sin número de factura","Sin comprobante el gasto no es deducible para IRAE y el IVA compras no se puede descontar.",R.filter(m=>m.fuente==="compras"&&m.cuenta==="5.1"&&!m.factura));
  add("media","Gastos sin centro de costos","No se puede saber si es costo de obra, de taller o de administración.",gastos.filter(m=>!m.centro));
  add("media","Gastos sin concepto","El pago existe pero no dice qué se pagó.",R.filter(m=>m.fuente==="egresos"&&!m.concepto));
  add("media","Pagos sin medio de pago","Sin el medio (banco, efectivo, cheque) no se puede conciliar contra el estado de cuenta.",R.filter(m=>m.fuente==="egresos"&&!m.medio));
  add("alta","Ajustes de saldo con proveedores","Diferencias contra los estados de cuenta de los proveedores que se cargaron como compra: son compras o pagos que nunca se registraron.",R.filter(m=>m.cuenta==="9.1"));
  add("media","Movimientos sin clasificar o transferencias sin identificar","Ninguna regla del plan de cuentas los reconoce.",R.filter(m=>m.cuenta==="9.9"||m.cuenta==="9.8"));
  R.filter(m=>m.alerta).length&&add("media","Pagos cargados como compra","Un pago en la hoja de COMPRAS suma como si fuera una compra.",R.filter(m=>m.alerta));
  if(cajaChicaUSD<-0.5)calidad.push({nivel:"alta",titulo:"Caja chica en negativo",detalle:"Se gastó más de lo que se repuso: faltan reposiciones por cargar o alguien está poniendo plata propia.",cantidad:1,monto:-cajaChicaUSD});
  if(costoResidual>0)calidad.push({nivel:"alta",titulo:"Costos sin asignar a una obra",detalle:`El ${Math.round(costoResidual/(costoResidual+costoDirecto||1)*100)}% de los costos está en «Residual taller»: así el margen por obra se ve mucho mejor de lo que es.`,cantidad:1,monto:costoResidual});
  const flujoNeg=flujo.filter(f=>f.neto<0);
  if(flujoNeg.length)calidad.push({nivel:"media",titulo:"Meses con más pagos que cobros",detalle:"Algo financió esa diferencia (banco, socios, préstamos) y no está registrado en la planilla.",cantidad:flujoNeg.length,monto:-flujoNeg.reduce((s,f)=>s+f.neto,0)});
  calidad.push({nivel:"baja",titulo:"Tipo de cambio fijo",detalle:`Todo se pasa a dólares a ${tc}. Con el TC real del día cambian los saldos en pesos y aparece diferencia de cambio.`,cantidad:0,monto:0});

  // Control: lo leído tiene que cerrar con los totales que calcula la planilla
  // (TABLERO, mes a mes). Si no cierra, algo se leyó mal y se avisa.
  const controles=(base.control||[]).map(c=>{
    const ms=movs.filter(m=>m.mes===c.mes);
    const cobros=ms.filter(m=>m.fuente==="ingresos").reduce((s,m)=>s+m.usd,0);
    const salidas=ms.filter(m=>m.fuente==="egresos").reduce((s,m)=>s+m.usd,0);
    const n=ms.filter(m=>m.fuente!=="compras").length;
    const ok=Math.abs(cobros-c.entro)<1&&Math.abs(salidas-c.salio)<1;
    return{mes:c.mes,planilla:c,obligo:{entro:cobros,salio:salidas,movimientos:n},ok};
  });
  const control={hay:controles.length>0,filas:controles,fallas:controles.filter(c=>!c.ok),descartadas:base.descartadas||[]};
  if(control.fallas.length)calidad.unshift({nivel:"alta",titulo:"Los totales no cierran con el TABLERO de la planilla",detalle:`En ${control.fallas.length} mes(es) lo que leyó Obligo no coincide con lo que calcula la planilla. Ver Flujo de caja → Control.`,cantidad:control.fallas.length,monto:control.fallas.reduce((s,c)=>s+Math.abs(c.obligo.entro-c.planilla.entro)+Math.abs(c.obligo.salio-c.planilla.salio),0)});
  if(control.descartadas.length)calidad.unshift({nivel:"alta",titulo:"Filas con importe que no se pudieron leer",detalle:"Tienen importe pero la fecha no se entiende: no entran en ningún estado.",cantidad:control.descartadas.length,monto:0});

  return{desde,hasta,meses,ultimoMes,mesesDatos,er,control,erMes,flujo,cobrosPorMedio,balance,obras,residual,cartera,calidad,
    movs:R,cuentas,grupos:plan.grupos,tc};
}
