/**
 * EVOBIKE CRM — Complemento Leads Whatsapp
 * Integración con Code.gs actual.
 *
 * PASO 1: Dentro de doGet(e), después de declarar "action" y antes de getLeads,
 * añade estos dos casos:
 *
 * if (action === "getWhatsappLeads") {
 *   return json({status:"ok", leads:getWhatsappLeads_(ss)});
 * }
 * if (action === "saveWhatsappLead") {
 *   return json(saveWhatsappLead_(ss, e.parameter || {}));
 * }
 *
 * PASO 2: Pega las funciones siguientes al final del proyecto.
 * La hoja "LEADS WHATSAPP" se crea automáticamente y queda separada de Facebook.
 */
const WHATSAPP_LEADS_SHEET = "LEADS WHATSAPP";
const WHATSAPP_LEADS_HEADERS = ["Fecha de registro","Ticket ID","Nombre","Teléfono","Correo electrónico","Ciudad","País","Procedencia","Mensaje inicial","ESTATUS","ASIGNADO A","ESTATUS WHATSAPP","Registrado por"];

function getWhatsappLeads_(ss) {
  const sh = ss.getSheetByName(WHATSAPP_LEADS_SHEET);
  if (!sh || sh.getLastRow() < 2) return [];
  const h = sh.getRange(1,1,1,sh.getLastColumn()).getValues()[0];
  return sh.getRange(2,1,sh.getLastRow()-1,sh.getLastColumn()).getValues().map(function(row,i){
    const o={}; h.forEach(function(k,j){o[k]=row[j];});
    o._row=i+2; o._sheet=WHATSAPP_LEADS_SHEET; return o;
  }).filter(function(o){return o.Nombre||o["Teléfono"];}).reverse();
}

function saveWhatsappLead_(ss,p) {
  const name=String(p.nombre||"").trim(), phone=String(p.telefono||"").replace(/\D/g,"");
  if(!name||phone.length<10||phone.length>15) throw new Error("Nombre y teléfono válido son obligatorios.");
  const lock=LockService.getScriptLock(); lock.waitLock(10000);
  try {
    const sh=ss.getSheetByName(WHATSAPP_LEADS_SHEET)||ss.insertSheet(WHATSAPP_LEADS_SHEET);
    if(sh.getLastRow()===0){
      sh.appendRow(WHATSAPP_LEADS_HEADERS);
      sh.getRange(1,1,1,WHATSAPP_LEADS_HEADERS.length).setBackground("#2b7a4b").setFontColor("#fff").setFontWeight("bold");
      sh.setFrozenRows(1);
    } else {
      const old=sh.getRange(1,1,1,sh.getLastColumn()).getValues()[0];
      WHATSAPP_LEADS_HEADERS.forEach(function(h){if(old.indexOf(h)<0)sh.getRange(1,sh.getLastColumn()+1).setValue(h);});
    }
    const id="WAPP-"+Utilities.getUuid().replace(/-/g,"").slice(0,8).toUpperCase();
    const values={"Fecha de registro":new Date(),"Ticket ID":id,"Nombre":name,"Teléfono":phone,"Correo electrónico":String(p.email||"").trim(),"Ciudad":String(p.ciudad||"").trim(),"País":String(p.pais||"México").trim(),"Procedencia":String(p.procedencia||"WhatsApp").trim(),"Mensaje inicial":String(p.mensaje||"").trim(),"ESTATUS":String(p.estatus||"Nuevo"),"ASIGNADO A":String(p.asignado||"SIN ASIGNAR").toUpperCase(),"ESTATUS WHATSAPP":String(p.whatsapp_status||"Por revisar"),"Registrado por":String(p.registrado_por||"")};
    const headers=sh.getRange(1,1,1,sh.getLastColumn()).getValues()[0];
    sh.appendRow(headers.map(function(h){return values[h]===undefined?"":values[h];}));
    return {status:"ok",ticket_id:id};
  } finally {lock.releaseLock();}
}