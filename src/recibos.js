// Recibos de sueldo APROBADOS: los que entrega el auditor, tal cual.
//
// El cálculo automático de Obligo sirve para borradores, pero no puede
// reproducir todo lo que aparece en un recibo real (antigüedad sobre laudo,
// retroactivos, licencia aparte, salario vacacional, préstamos en cuotas…).
// Un recibo aprobado guarda los renglones exactos y manda sobre el cálculo.
//
// Formato del Excel que se importa (el de los estudios): una hoja por
// empleado con el recibo en las columnas B a G:
//   B-C-D = haberes (descripción, detalle, importe)
//   E-F-G = descuentos (descripción, detalle, importe)
// y los totales «TOTAL GRAVADO BPS», «Monto gravado IRPF», «LIQUIDO A COBRAR».
// Si el archivo no tiene los valores calculados guardados (fórmulas sin
// caché), las fórmulas se calculan acá.

// ─── EVALUADOR DE FÓRMULAS ────────────────────────────────────────
// Alcanza para las fórmulas de un recibo: + - * / ^, paréntesis, celdas,
// rangos, otras hojas, SUM, ROUND, ABS, MIN, MAX, IF, TEXT y &.
function colNum(c){let n=0;for(const ch of c.replace(/\$/g,""))n=n*26+ch.charCodeAt(0)-64;return n;}
function colTxt(n){let s="";while(n>0){const m=(n-1)%26;s=String.fromCharCode(65+m)+s;n=Math.floor((n-1)/26);}return s;}
function tokens(f){
  const out=[];let i=0;
  const re=/^(?:('(?:[^']|'')+'|[A-Za-z_][\w.]*)!)?(\$?[A-Z]{1,3}\$?\d+)(?::(\$?[A-Z]{1,3}\$?\d+))?/;
  while(i<f.length){
    const ch=f[i];
    if(/\s/.test(ch)){i++;continue;}
    if(ch==='"'){let j=i+1,s="";while(j<f.length){if(f[j]==='"'){if(f[j+1]==='"'){s+='"';j+=2;continue;}break;}s+=f[j++];}out.push({t:"str",v:s});i=j+1;continue;}
    const m=f.slice(i).match(re);
    if(m&&!/^[A-Z]{1,3}\d+\(/.test(f.slice(i))){
      const hoja=m[1]?m[1].replace(/^'|'$/g,"").replace(/''/g,"'"):null;
      out.push({t:"ref",hoja,a:m[2].replace(/\$/g,""),b:m[3]?m[3].replace(/\$/g,""):null});i+=m[0].length;continue;
    }
    const n=f.slice(i).match(/^\d+(\.\d+)?(E[+-]?\d+)?%?/i);
    if(n){out.push({t:"num",v:parseFloat(n[0])/(n[0].endsWith("%")?100:1)});i+=n[0].length;continue;}
    const fn=f.slice(i).match(/^([A-Z][A-Z0-9.]*)\(/i);
    if(fn){out.push({t:"fn",v:fn[1].toUpperCase()});i+=fn[0].length;continue;}
    const op=f.slice(i).match(/^(<>|<=|>=|[-+*/^&(),=<>])/);
    if(op){out.push({t:"op",v:op[1]});i+=op[1].length;continue;}
    throw new Error("No entiendo la fórmula: "+f);
  }
  return out;
}
export function crearEvaluador(wb){
  const memo=new Map();
  const celda=(hoja,ref,pila=new Set())=>{
    const ws=wb.Sheets[hoja];if(!ws)throw new Error(`No existe la hoja ${hoja}`);
    const k=hoja+"!"+ref;if(memo.has(k))return memo.get(k);
    if(pila.has(k))throw new Error("Referencia circular en "+k);
    const c=ws[ref];let v;
    if(!c||(c.t==="z"&&!c.f))v=null;
    else if(c.f&&(c.v==null||c.t==="z"))v=evaluar(hoja,c.f,new Set([...pila,k]));
    else v=c.v instanceof Date?c.v:c.v;
    memo.set(k,v);return v;
  };
  const rango=(hoja,a,b,pila)=>{
    const [,ca,ra]=a.match(/([A-Z]+)(\d+)/),[,cb,rb]=b.match(/([A-Z]+)(\d+)/);
    const out=[];
    for(let r=Math.min(+ra,+rb);r<=Math.max(+ra,+rb);r++)for(let c=Math.min(colNum(ca),colNum(cb));c<=Math.max(colNum(ca),colNum(cb));c++)out.push(celda(hoja,colTxt(c)+r,pila));
    return out;
  };
  const num=(v)=>typeof v==="number"?v:v==null||v===""?0:typeof v==="boolean"?+v:isNaN(+v)?0:+v;
  function evaluar(hoja,f,pila){
    const tk=tokens(String(f).replace(/^=/,""));let p=0;
    const ver=()=>tk[p],sig=()=>tk[p++];
    const espera=(v)=>{const t=sig();if(!t||t.v!==v)throw new Error(`Falta «${v}» en ${f}`);};
    function primario(){
      const t=sig();
      if(!t)throw new Error("Fórmula incompleta: "+f);
      if(t.t==="num"||t.t==="str")return t.v;
      if(t.t==="ref")return t.b?rango(t.hoja||hoja,t.a,t.b,pila):celda(t.hoja||hoja,t.a,pila);
      if(t.t==="op"&&t.v==="("){const v=expr();espera(")");return v;}
      if(t.t==="op"&&(t.v==="-"||t.v==="+")){const v=num(potencia());return t.v==="-"?-v:v;}
      if(t.t==="fn"){
        const args=[];if(!(ver()&&ver().v===")")){args.push(expr());while(ver()&&ver().v===","){sig();args.push(expr());}}
        espera(")");
        const plano=args.flat(Infinity).filter(v=>typeof v==="number");
        switch(t.v){
          case "SUM":return plano.reduce((s,v)=>s+v,0);
          case "ROUND":{const d=num(args[1]);const m=Math.pow(10,d);return Math.round(num(args[0])*m+Math.sign(num(args[0]))*1e-9)/m;}
          case "ABS":return Math.abs(num(args[0]));
          case "MIN":return Math.min(...plano);
          case "MAX":return Math.max(...plano);
          case "IF":return args[0]?args[1]:(args[2]??false);
          case "TEXT":return String(num(args[0]));
          default:throw new Error(`Función ${t.v} no soportada`);
        }
      }
      throw new Error("No entiendo la fórmula: "+f);
    }
    function potencia(){let v=primario();while(ver()&&ver().v==="^"){sig();v=Math.pow(num(v),num(primario()));}return v;}
    function producto(){let v=potencia();while(ver()&&(ver().v==="*"||ver().v==="/")){const o=sig().v;const w=num(potencia());v=o==="*"?num(v)*w:num(v)/w;}return v;}
    function suma(){let v=producto();while(ver()&&(ver().v==="+"||ver().v==="-")){const o=sig().v;const w=num(producto());v=o==="+"?num(v)+w:num(v)-w;}return v;}
    function concat(){let v=suma();while(ver()&&ver().v==="&"){sig();v=String(v??"")+String(suma()??"");}return v;}
    function expr(){let v=concat();while(ver()&&["=","<>","<",">","<=",">="].includes(ver().v)){const o=sig().v;const w=concat();v={"=":v==w,"<>":v!=w,"<":v<w,">":v>w,"<=":v<=w,">=":v>=w}[o];}return v;}
    const v=expr();if(p<tk.length)throw new Error("Sobra algo en la fórmula: "+f);return v;
  }
  return{celda};
}

// ─── LECTURA DE UN RECIBO ─────────────────────────────────────────
const txt=(v)=>v==null?"":String(v).trim();
const n2=(v)=>Math.round((+v||0)*100)/100;
const isoDe=(v)=>{
  if(v instanceof Date)return`${v.getFullYear()}-${String(v.getMonth()+1).padStart(2,"0")}-${String(v.getDate()).padStart(2,"0")}`;
  const m=txt(v).match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);return m?`${m[3]}-${m[2].padStart(2,"0")}-${m[1].padStart(2,"0")}`:"";
};
export const soloDigitos=(s)=>txt(s).replace(/\D/g,"");
const sinTildes=(s)=>txt(s).normalize("NFD").replace(/[̀-ͯ]/g,"").toLowerCase();

// Qué es cada renglón de descuento: los aportes son los que van al BPS
export function tipoDescuento(desc){
  const d=sinTildes(desc);
  if(/jubilat|frl|reconversion|enfermedad|snis|fonasa/.test(d))return"aporte";
  if(/irpf/.test(d))return"irpf";
  if(/prestamo/.test(d))return"prestamo";
  if(/adelanto/.test(d))return"adelanto";
  return"otro";
}

function leerHoja(wb,ev,nombreHoja){
  const ws=wb.Sheets[nombreHoja];
  const ref=ws["!ref"];if(!ref)return null;
  const ultima=+ref.split(":")[1].match(/\d+/)[0];
  const v=(c,r)=>{try{return ev.celda(nombreHoja,c+r);}catch(e){return{__error:e.message};}};
  const t=(c,r)=>{const x=v(c,r);return x&&x.__error?"":txt(x);};
  // Busca el primer bloque: la fila con «HABERES» en B
  let fH=0;for(let r=1;r<=Math.min(ultima,40);r++)if(/^haberes$/i.test(t("B",r))){fH=r;break;}
  if(!fH)return null;
  let fNombre=0;for(let r=1;r<fH;r++)if(/^(c\.?\s?i\.?|doc\.?|documento):?$/i.test(t("D",r))){fNombre=r;break;}
  const datos={hoja:nombreHoja,errores:[]};
  if(fNombre){
    datos.nombreRecibo=t("B",fNombre);datos.ci=t("E",fNombre);datos.ingreso=isoDe(v("G",fNombre));
  }
  for(let r=1;r<fH;r++){
    const b=sinTildes(t("B",r));
    if(b.startsWith("cargo"))datos.cargo=t("C",r);
    if(/^(modalidad|remuneracion)/.test(b))datos.modalidad=t("C",r);
    if(sinTildes(t("D",r)).startsWith("horario"))datos.horario=t("E",r);
    if(sinTildes(t("F",r)).startsWith("mes")){const m=v("G",r);if(m instanceof Date)datos.mes=`${String(m.getMonth()+1).padStart(2,"0")}/${m.getFullYear()}`;}
    if(r===2||r===1){const e=t("B",r);if(e&&!datos.empresa&&!/^rut/i.test(e))datos.empresa=e;}
  }
  const num=(c,r,etq)=>{const x=v(c,r);if(x&&x.__error){datos.errores.push(`${etq}: ${x.__error}`);return 0;}return +x||0;};
  datos.haberes=[];datos.descuentos=[];
  let r=fH+2;
  for(;r<=ultima&&r<fH+40;r++){
    const b=t("B",r);
    if(/^total gravado/i.test(sinTildes(b)))break;
    const hd=b,hi=num("D",r,hd||`D${r}`),dd=t("E",r),di=num("G",r,dd||`G${r}`);
    if(hd&&(hi||t("D",r)!==""))datos.haberes.push({desc:hd,detalle:t("C",r),importe:n2(hi)});
    if(dd&&(di||t("G",r)!==""))datos.descuentos.push({desc:dd,detalle:t("F",r),importe:n2(di),tipo:tipoDescuento(dd)});
  }
  datos.gravadoBPS=n2(num("D",r,"Total gravado BPS"));
  datos.totalDescuentos=n2(num("G",r,"Total descuentos"));
  for(let k=r+1;k<r+8;k++){
    const b=sinTildes(t("B",k)),e=sinTildes(t("E",k));
    if(b.startsWith("monto gravado irpf"))datos.gravadoIRPF=n2(num("D",k,"Gravado IRPF"));
    if(b.startsWith("liquido a cobrar"))datos.liquido=n2(num("D",k,"Líquido"));
    if(e.startsWith("total neto"))datos.neto=n2(num("G",k,"Total neto"));
    if(e.startsWith("redondeo"))datos.redondeo=n2(num("G",k,"Redondeo"));
  }
  if(datos.gravadoIRPF==null)datos.gravadoIRPF=datos.gravadoBPS;
  return datos;
}

// Arma el recibo aprobado a partir de lo leído (o cargado a mano)
export function armarRecibo(d,origen){
  const sumaH=d.haberes.reduce((s,h)=>s+h.importe,0);
  const aportes=d.descuentos.filter(x=>x.tipo==="aporte").reduce((s,x)=>s+x.importe,0);
  const de=(tipo)=>d.descuentos.filter(x=>x.tipo===tipo).reduce((s,x)=>s+x.importe,0);
  const prest=d.descuentos.find(x=>x.tipo==="prestamo");
  const cuota=prest?(prest.desc.match(/\((\d+)\s*\/\s*(\d+)\)/)||[]):[];
  // Lo que se cobra y no va al BPS (salario vacacional): haberes por encima del gravado
  const noBPS=n2(Math.max(0,sumaH-d.gravadoBPS));
  const avisos=[...(d.errores||[])];
  const totalDesc=n2(d.descuentos.reduce((s,x)=>s+x.importe,0));
  if(d.totalDescuentos&&Math.abs(totalDesc-d.totalDescuentos)>1)avisos.push(`Los descuentos suman ${totalDesc} y el recibo dice ${d.totalDescuentos}.`);
  const liqCalc=Math.round(sumaH-totalDesc);
  if(d.liquido!=null&&Math.abs(liqCalc-d.liquido)>1)avisos.push(`Haberes − descuentos da ${liqCalc} y el líquido del recibo es ${d.liquido}.`);
  return{
    estado:"aprobado",
    empleado:{nombre:d.nombreRecibo||"",ci:d.ci||"",cargo:d.cargo||"",modalidad:d.modalidad||"",ingreso:d.ingreso||"",horario:d.horario||""},
    haberes:d.haberes,descuentos:d.descuentos,
    gravadoBPS:d.gravadoBPS,gravadoIRPF:d.gravadoIRPF,noBPS,
    aportes:n2(aportes),irpf:n2(de("irpf")),adelantos:n2(de("adelanto")),prestamo:n2(de("prestamo")),
    prestamoCuota:cuota[1]?`${cuota[1]}/${cuota[2]}`:"",
    totalDescuentos:totalDesc,liquido:d.liquido!=null?d.liquido:liqCalc,redondeo:d.redondeo??0,
    origen:{...origen,hoja:d.hoja},avisos,
  };
}

// Lee un Excel de sueldos completo: una hoja por empleado
export function leerRecibosXlsx(buffer,XLSX,nombreArchivo){
  const wb=XLSX.read(buffer,{type:"array",cellDates:true,cellFormula:true,sheetStubs:true});
  const ev=crearEvaluador(wb);
  const recibos=[];const ignoradas=[];
  let sinCache=false;
  for(const h of wb.SheetNames){
    const ws=wb.Sheets[h];
    if(Object.keys(ws).some(k=>k[0]!=="!"&&ws[k].f&&(ws[k].v==null||ws[k].t==="z")))sinCache=true;
    let d;try{d=leerHoja(wb,ev,h);}catch(e){ignoradas.push(`${h}: ${e.message}`);continue;}
    if(!d){ignoradas.push(h);continue;}
    recibos.push({hoja:h,datos:d,recibo:armarRecibo(d,{archivo:nombreArchivo,importado:new Date().toISOString()})});
  }
  const meses=[...new Set(recibos.map(r=>r.datos.mes).filter(Boolean))];
  return{recibos,ignoradas,meses,periodo:meses[0]||null,empresa:recibos[0]?.datos.empresa||"",sinCache};
}

// ─── EMPLEADOS ────────────────────────────────────────────────────
// A qué empleado del cliente corresponde un recibo: primero por cédula, después por nombre
export function buscarEmpleado(employees,rec,hoja){
  const ci=soloDigitos(rec.empleado.ci);
  if(ci){const e=employees.find(e=>soloDigitos(e.ci)===ci);if(e)return e;}
  const palabras=(s)=>new Set(sinTildes(s).replace(/,/g," ").split(/\s+/).filter(w=>w.length>2));
  const objetivo=new Set([...palabras(rec.empleado.nombre),...palabras(hoja)]);
  let mejor=null,pts=0;
  for(const e of employees){
    const p=[...palabras(`${e.name} ${e.nombres||""} ${e.apellidos||""}`)].filter(w=>objetivo.has(w)).length;
    if(p>pts){pts=p;mejor=e;}
  }
  return pts>=2?mejor:null;
}
// ¿El empleado trabajó en ese mes? (ingreso / egreso con fecha)
export function activoEn(emp,period){
  const [m,y]=period.split("/");
  const ini=`${y}-${m}-01`,fin=`${y}-${m}-31`;
  if(emp.ingreso&&emp.ingreso>fin)return false;
  if(emp.egreso&&emp.egreso<ini)return false;
  return true;
}
// Recibo aprobado del empleado en el mes, si existe
export const reciboAprobado=(client,period,empId)=>((client.recibosAprobados||{})[period]||{})[empId]||null;
