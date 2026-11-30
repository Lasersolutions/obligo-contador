// Obligo en la nube (Supabase, proyecto Laser Solutions).
//
// Reglas:
// · El navegador sigue guardando todo (localStorage) para trabajar sin conexión.
//   La nube es la copia compartida entre dispositivos.
// · Un registro por cliente con número de versión. Se guarda siempre "sobre" la
//   versión que se editó; si en la nube hay otra, NO se pisa: queda un conflicto
//   visible para elegir cuál vale. Nunca se resuelve en silencio.
// · Las credenciales de los clientes (DGI, BPS, e-factura…) se cifran en el
//   navegador con la frase del estudio antes de subir. En la nube no se leen.
// · Nada sube solo la primera vez: la migración la confirma una persona.
import { createClient } from "@supabase/supabase-js";

const URL_NUBE=import.meta.env?.VITE_SUPABASE_URL||"https://bktogvcyuihiupxmrhwu.supabase.co";
const CLAVE_PUBLICA=import.meta.env?.VITE_SUPABASE_KEY||"sb_publishable_QjcauEyjkvBrH3DzKylntg_wXjkuUBS";
export const sb=createClient(URL_NUBE,CLAVE_PUBLICA,{auth:{persistSession:true,autoRefreshToken:true,storageKey:"obligo_sesion"}});

const ls={
  get(k){try{const s=localStorage.getItem(k);return s?JSON.parse(s):null;}catch(e){return null;}},
  set(k,v){try{localStorage.setItem(k,JSON.stringify(v));return true;}catch(e){return false;}},
  del(k){try{localStorage.removeItem(k);}catch(e){}},
};

// ─── SESIÓN ───────────────────────────────────────────────────────
// La membresía (estudio y rol) se recuerda en el dispositivo para poder
// entrar sin conexión con una sesión ya abierta.
async function miembroDe(email){
  const {data,error}=await sb.from("obligo_miembros").select("email,estudio,rol,nombre").maybeSingle();
  if(error)throw new Error(error.message);
  if(!data)throw new Error(`${email} no tiene acceso a Obligo. Pedile al administrador que lo agregue.`);
  const m={email:data.email,estudio:data.estudio,role:data.rol,name:data.nombre,id:data.email,nube:true};
  ls.set("obligo_miembro",m);
  return m;
}
export async function entrar(email,pass){
  const {data,error}=await sb.auth.signInWithPassword({email:email.trim().toLowerCase(),password:pass});
  if(error)throw new Error(error.message==="Invalid login credentials"?"Email o contraseña incorrectos.":error.message);
  try{return await miembroDe(data.user.email);}
  catch(e){await sb.auth.signOut();throw e;}
}
export async function sesionGuardada(){
  const {data}=await sb.auth.getSession();
  if(!data?.session)return null;
  const m=ls.get("obligo_miembro");
  if(m&&m.email===data.session.user.email)return m;
  try{return await miembroDe(data.session.user.email);}catch(e){return null;}
}
export async function salir(){ls.del("obligo_miembro");try{await sb.auth.signOut();}catch(e){}}

// ─── CIFRADO DE CREDENCIALES ──────────────────────────────────────
const b64=(buf)=>btoa(String.fromCharCode(...new Uint8Array(buf)));
const deB64=(s)=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
async function derivar(frase,salt){
  const base=await crypto.subtle.importKey("raw",new TextEncoder().encode(frase),"PBKDF2",false,["deriveKey"]);
  return crypto.subtle.deriveKey({name:"PBKDF2",salt:deB64(salt),iterations:250000,hash:"SHA-256"},base,{name:"AES-GCM",length:256},false,["encrypt","decrypt"]);
}
async function cifrar(clave,obj){
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const ct=await crypto.subtle.encrypt({name:"AES-GCM",iv},clave,new TextEncoder().encode(JSON.stringify(obj)));
  return{__cifrado:b64(iv)+"."+b64(ct)};
}
async function descifrar(clave,blob){
  const [iv,ct]=blob.__cifrado.split(".");
  const pt=await crypto.subtle.decrypt({name:"AES-GCM",iv:deB64(iv)},clave,deB64(ct));
  return JSON.parse(new TextDecoder().decode(pt));
}
const claveFrase=(estudio)=>`obligo_frase_${estudio}`;
// ¿El estudio ya tiene frase creada? (fila "seguridad" en la nube)
export async function estadoFrase(estudio){
  const {data,error}=await sb.from("obligo_registros").select("datos").eq("tipo","seguridad").eq("clave","frase").maybeSingle();
  if(error)throw new Error(error.message);
  return{existe:!!data,recordada:!!ls.get(claveFrase(estudio)),datos:data?.datos||null};
}
// Crea la frase (primera vez) o la verifica. Queda recordada en este dispositivo.
export async function usarFrase(estudio,frase,crear){
  if(!frase||frase.length<8)throw new Error("La frase tiene que tener al menos 8 caracteres.");
  const est=await estadoFrase(estudio);
  if(crear){
    if(est.existe)throw new Error("El estudio ya tiene una frase. Ingresala en vez de crear otra.");
    const salt=b64(crypto.getRandomValues(new Uint8Array(16)));
    const k=await derivar(frase,salt);
    const verificador=await cifrar(k,{ok:"obligo"});
    const {data,error}=await sb.rpc("obligo_guardar",{p_tipo:"seguridad",p_clave:"frase",p_datos:{salt,verificador},p_version:0,p_borrado:false});
    if(error)throw new Error(error.message);
    if(!data.ok)throw new Error("Otro dispositivo creó la frase recién. Ingresala.");
  }else{
    if(!est.existe)throw new Error("Todavía no hay frase: creala primero.");
    const k=await derivar(frase,est.datos.salt);
    try{const v=await descifrar(k,est.datos.verificador);if(v.ok!=="obligo")throw 0;}
    catch(e){throw new Error("La frase no es correcta.");}
  }
  ls.set(claveFrase(estudio),frase);
  return true;
}
async function claveDelEstudio(estudio){
  const frase=ls.get(claveFrase(estudio));
  if(!frase)return null;
  const est=ls.get(`obligo_salt_${estudio}`)||(await estadoFrase(estudio)).datos?.salt;
  if(!est)return null;
  ls.set(`obligo_salt_${estudio}`,est);
  return derivar(frase,est);
}

// ─── SINCRONIZACIÓN ───────────────────────────────────────────────
// Huella de lo último que se mandó o bajó de cada registro: si el dato local
// cambió respecto de esa huella, hay algo por subir.
const huella=(o)=>{const s=JSON.stringify(o);let h=5381;for(let i=0;i<s.length;i++)h=((h<<5)+h+s.charCodeAt(i))|0;return h+":"+s.length;};
// La config sube sin las contraseñas del login viejo (en la nube manda el login real)
const configParaNube=(c)=>{const {adminPass,secretariaPass,...resto}=c||{};return resto;};

export function crearSincronizador(estudio){
  const kEstado=`obligo_nube_${estudio}`;
  let st=ls.get(kEstado)||{versiones:{},huellas:{},ultimo:null,conflictos:[]};
  const persistir=()=>ls.set(kEstado,st);
  let clave=null;
  const k=(tipo,id)=>`${tipo}:${id}`;

  async function aNube(tipo,datos){
    if(tipo!=="cliente")return configParaNube(datos);
    // Si en este dispositivo no se pudieron abrir las credenciales, subir el
    // cliente las borraría en la nube: se frena.
    if(datos.credencialesBloqueadas)throw new Error(`Las credenciales de ${datos.name||"un cliente"} no se pudieron descifrar con la frase de este dispositivo.`);
    const {credentials,credencialesBloqueadas,...resto}=datos;
    if(!clave)clave=await claveDelEstudio(estudio);
    if(!clave)throw new Error("Falta la frase del estudio en este dispositivo.");
    return{...resto,credentials:await cifrar(clave,credentials||{})};
  }
  async function deNube(tipo,datos){
    if(tipo!=="cliente"||!datos?.credentials?.__cifrado)return datos;
    if(!clave)clave=await claveDelEstudio(estudio);
    try{return{...datos,credentials:await descifrar(clave,datos.credentials)};}
    catch(e){return{...datos,credentials:{},credencialesBloqueadas:true};}
  }

  return{
    get conflictos(){return st.conflictos;},
    get vinculado(){return Object.keys(st.versiones).length>0;},

    // Todo lo que hay en la nube para el estudio
    async bajarTodo(){
      const {data,error}=await sb.from("obligo_registros").select("tipo,clave,datos,version,borrado,actualizado,actualizado_por").in("tipo",["cliente","config"]);
      if(error)throw new Error(error.message);
      const clientes=[];let config=null;let ultimo=st.ultimo;
      for(const r of data){
        const dat=await deNube(r.tipo,r.datos);
        st.versiones[k(r.tipo,r.clave)]=r.version;
        if(!r.borrado){
          st.huellas[k(r.tipo,r.clave)]=huella(r.tipo==="cliente"?dat:configParaNube(dat));
          if(r.tipo==="cliente")clientes.push(dat);else config=dat;
        }else delete st.huellas[k(r.tipo,r.clave)];
        if(!ultimo||r.actualizado>ultimo)ultimo=r.actualizado;
      }
      st.ultimo=ultimo;persistir();
      return{clientes,config,vacia:!data.some(r=>r.tipo==="cliente")};
    },

    // Sube lo que cambió desde la última vez. Devuelve {subidos, conflictos, error}
    async subir(clients,config){
      const docs=clients.map(c=>["cliente",String(c.id),c]);
      if(config)docs.push(["config","main",config]);
      const vivos=new Set(docs.map(([t,id])=>k(t,id)));
      let subidos=0;const nuevosConf=[];
      const enConflicto=new Set(st.conflictos.map(c=>k(c.tipo,c.clave)));
      for(const [tipo,id,dat] of docs){
        const kk=k(tipo,id);
        if(enConflicto.has(kk))continue;
        const h=huella(tipo==="cliente"?dat:configParaNube(dat));
        if(st.huellas[kk]===h)continue;
        const {data,error}=await sb.rpc("obligo_guardar",{p_tipo:tipo,p_clave:id,p_datos:await aNube(tipo,dat),p_version:st.versiones[kk]||0,p_borrado:false});
        if(error)throw new Error(error.message);
        if(data.ok){st.versiones[kk]=data.version;st.huellas[kk]=h;subidos++;}
        else{
          const remoto=data.actual?await deNube(tipo,data.actual.datos):null;
          // Si la nube ya tiene exactamente lo mismo, no es un conflicto
          if(remoto&&huella(tipo==="cliente"?remoto:configParaNube(remoto))===h){st.versiones[kk]=data.actual.version;st.huellas[kk]=h;continue;}
          nuevosConf.push({tipo,clave:id,nombre:dat.name||"Configuración",local:dat,remoto,versionRemota:data.actual?.version||0,
            cuando:data.actual?.actualizado,quien:data.actual?.actualizado_por,borradoRemoto:!!data.actual?.borrado});
        }
        persistir();
      }
      // Clientes que ya no están en este dispositivo: se marcan borrados en la nube
      for(const kk of Object.keys(st.huellas)){
        if(!kk.startsWith("cliente:")||vivos.has(kk)||enConflicto.has(kk))continue;
        const id=kk.slice(8);
        const {data,error}=await sb.rpc("obligo_guardar",{p_tipo:"cliente",p_clave:id,p_datos:{id},p_version:st.versiones[kk]||0,p_borrado:true});
        if(error)throw new Error(error.message);
        if(data.ok){st.versiones[kk]=data.version;delete st.huellas[kk];subidos++;}
        persistir();
      }
      if(nuevosConf.length){st.conflictos=[...st.conflictos,...nuevosConf];persistir();}
      return{subidos,conflictos:st.conflictos};
    },

    // Trae lo que otros dispositivos cambiaron. Aplica sólo lo que acá no se tocó;
    // si los dos lados cambiaron el mismo cliente, queda como conflicto.
    async traerCambios(clients,config){
      let q=sb.from("obligo_registros").select("tipo,clave,datos,version,borrado,actualizado,actualizado_por").in("tipo",["cliente","config"]);
      if(st.ultimo)q=q.gt("actualizado",st.ultimo);
      const {data,error}=await q;
      if(error)throw new Error(error.message);
      const porId=new Map(clients.map(c=>[String(c.id),c]));
      const aplicar={clientes:new Map(),borrar:new Set(),config:null};
      for(const r of data){
        const kk=k(r.tipo,r.clave);
        if(!st.ultimo||r.actualizado>st.ultimo)st.ultimo=r.actualizado;
        if((st.versiones[kk]||0)>=r.version)continue;           // ya lo tenemos (lo subimos nosotros)
        const remoto=await deNube(r.tipo,r.datos);
        const local=r.tipo==="cliente"?porId.get(r.clave):config;
        const hLocal=local?huella(r.tipo==="cliente"?local:configParaNube(local)):null;
        const sinTocar=!local||hLocal===st.huellas[kk];
        if(sinTocar){
          st.versiones[kk]=r.version;
          if(r.borrado){delete st.huellas[kk];if(r.tipo==="cliente")aplicar.borrar.add(r.clave);}
          else{
            st.huellas[kk]=huella(r.tipo==="cliente"?remoto:configParaNube(remoto));
            if(r.tipo==="cliente")aplicar.clientes.set(r.clave,remoto);else aplicar.config=remoto;
          }
        }else if(!st.conflictos.some(c=>k(c.tipo,c.clave)===kk)){
          st.conflictos.push({tipo:r.tipo,clave:r.clave,nombre:local?.name||"Configuración",local,remoto,versionRemota:r.version,cuando:r.actualizado,quien:r.actualizado_por,borradoRemoto:r.borrado});
        }
      }
      persistir();
      return aplicar;
    },

    // Resolver un conflicto: "nube" adopta la versión de la nube; "mia" la vuelve
    // a subir encima (queda la de la nube en el historial).
    async resolver(conf,eleccion){
      const kk=k(conf.tipo,conf.clave);
      if(eleccion==="nube"){
        st.versiones[kk]=conf.versionRemota;
        if(conf.borradoRemoto)delete st.huellas[kk];
        else st.huellas[kk]=huella(conf.tipo==="cliente"?conf.remoto:configParaNube(conf.remoto));
      }else{
        const {data,error}=await sb.rpc("obligo_guardar",{p_tipo:conf.tipo,p_clave:conf.clave,p_datos:await aNube(conf.tipo,conf.local),p_version:conf.versionRemota,p_borrado:false});
        if(error)throw new Error(error.message);
        if(!data.ok)throw new Error("La nube volvió a cambiar mientras resolvías. Probá de nuevo.");
        st.versiones[kk]=data.version;st.huellas[kk]=huella(conf.tipo==="cliente"?conf.local:configParaNube(conf.local));
      }
      st.conflictos=st.conflictos.filter(c=>k(c.tipo,c.clave)!==kk);
      persistir();
    },
  };
}
