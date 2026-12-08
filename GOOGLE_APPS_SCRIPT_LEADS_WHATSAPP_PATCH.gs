/**
 * EVOBIKE CRM — Complemento Leads Whatsapp (v2)
 * Integración aditiva: no reemplaza ni modifica las funciones de Facebook Leads.
 *
 * INTEGRACIÓN EN doGet(e):
 * Inserta estos dos bloques después de obtener ss y action, ANTES del bloque
 * getLeads / fallback de creación de leads:
 *
 * if (action === "getWhatsappLeads") {
 *   return json({status:"ok", leads:getWhatsappLeads_(ss)});
 * }
 * if (action === "saveWhatsappLead") {
 *   return json(saveWhatsappLead_(ss, e.parameter || {}));
 * }
 *
 * Después pega TODO este archivo al final del Code.gs original.
 *
 * NOTA DE SEGURIDAD:
 * Estos endpoints heredan el acceso público/configuración actual del Web App.
 * El CRM valida roles en el navegador, pero Code.gs no verifica una sesión
 * autenticada. Por tanto, los roles y el vendedor enviados por el navegador
 * no constituyen autorización de servidor. No publicar información sensible
 * hasta implementar autenticación verificable en servidor.
 */
const WHATSAPP_LEADS_SHEET = "LEADS WHATSAPP";
const WHATSAPP_LEADS_HEADERS = [
  "Fecha de registro", "Ticket ID", "Nombre", "Teléfono",
  "Correo electrónico", "Ciudad", "País", "Procedencia",
  "Mensaje inicial", "ESTATUS", "ASIGNADO A",
  "ESTATUS WHATSAPP", "Registrado por", "CERRADO CON VENTA"
];
const WHATSAPP_SELLERS = ["DYLAN", "YOANA", "CINDY", "ERET", "NADIA"];
const WHATSAPP_STATUSES = ["Nuevo", "Contactado", "En seguimiento", "Cerrado", "Descartado"];
const WHATSAPP_NUMBER_STATUSES = ["Por revisar", "Probable WhatsApp", "Número incompleto / Revisar"];

/** Lee únicamente la hoja independiente de Leads Whatsapp. */
function getWhatsappLeads_(ss) {
  const sh = ss.getSheetByName(WHATSAPP_LEADS_SHEET);
  if (!sh || sh.getLastRow() < 2) return [];
  const lastCol = sh.getLastColumn();
  if (!lastCol) return [];
  const headers = sh.getRange(1, 1, 1, lastCol).getDisplayValues()[0];
  return sh.getRange(2, 1, sh.getLastRow() - 1, lastCol).getValues()
    .map(function(row, i) {
      const item = {};
      headers.forEach(function(key, j) {
        const value = row[j];
        item[key] = value instanceof Date ? value.toISOString() : value;
      });
      item._row = i + 2;
      item._sheet = WHATSAPP_LEADS_SHEET;
      return item;
    })
    .filter(function(item) { return item["Nombre"] || item["Teléfono"]; })
    .reverse();
}

/** Normaliza texto y evita que contenido aportado por usuarios se interprete como fórmula. */
function whatsappText_(value, maxLength, fallback) {
  let s = value == null ? "" : String(value);
  s = s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim();
  if (s.length > maxLength) s = s.slice(0, maxLength);
  if (!s && fallback !== undefined) s = fallback;
  if (/^[=+\-@]/.test(s)) s = "'" + s;
  return s;
}

/** Guarda un lead con validación, límites y asignación round-robin para registros sin vendedor. */
function saveWhatsappLead_(ss, p) {
  p = p || {};
  const name = whatsappText_(p.nombre, 120, "");
  const phone = String(p.telefono || "").replace(/\D/g, "");
  const email = whatsappText_(p.email, 160, "");
  if (!name) throw new Error("El nombre es obligatorio.");
  if (phone.length < 10 || phone.length > 15) throw new Error("El teléfono debe contener entre 10 y 15 dígitos.");
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("El correo electrónico no tiene un formato válido.");

  const requestedSeller = String(p.asignado || "").trim().toUpperCase();
  if (requestedSeller && requestedSeller !== "SIN ASIGNAR" && WHATSAPP_SELLERS.indexOf(requestedSeller) === -1) {
    throw new Error("El vendedor seleccionado no es válido.");
  }
  const requestedStatus = String(p.estatus || "Nuevo").trim();
  const status = WHATSAPP_STATUSES.indexOf(requestedStatus) >= 0 ? requestedStatus : "Nuevo";
  const requestedWaStatus = String(p.whatsapp_status || "Por revisar").trim();
  const waStatus = WHATSAPP_NUMBER_STATUSES.indexOf(requestedWaStatus) >= 0 ? requestedWaStatus : "Por revisar";

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const sh = ss.getSheetByName(WHATSAPP_LEADS_SHEET) || ss.insertSheet(WHATSAPP_LEADS_SHEET);
    if (sh.getLastRow() === 0) {
      sh.getRange(1, 1, 1, WHATSAPP_LEADS_HEADERS.length).setValues([WHATSAPP_LEADS_HEADERS]);
      sh.getRange(1, 1, 1, WHATSAPP_LEADS_HEADERS.length)
        .setBackground("#2b7a4b").setFontColor("#ffffff").setFontWeight("bold");
      sh.setFrozenRows(1);
    } else {
      const currentLastCol = Math.max(sh.getLastColumn(), 1);
      const existing = sh.getRange(1, 1, 1, currentLastCol).getDisplayValues()[0];
      WHATSAPP_LEADS_HEADERS.forEach(function(header) {
        if (existing.indexOf(header) === -1) {
          sh.getRange(1, sh.getLastColumn() + 1).setValue(header);
          existing.push(header);
        }
      });
    }

    let seller = requestedSeller;
    if (!seller || seller === "SIN ASIGNAR") {
      const props = PropertiesService.getScriptProperties();
      const last = Number(props.getProperty("WHATSAPP_LAST_SELLER_INDEX") || "-1");
      const next = (Number.isFinite(last) ? last + 1 : 0) % WHATSAPP_SELLERS.length;
      seller = WHATSAPP_SELLERS[next];
      props.setProperty("WHATSAPP_LAST_SELLER_INDEX", String(next));
    }

    const ticket = "WAPP-" + Utilities.getUuid().replace(/-/g, "").slice(0, 8).toUpperCase();
    const values = {
      "Fecha de registro": new Date(),
      "Ticket ID": ticket,
      "Nombre": name,
      "Teléfono": phone,
      "Correo electrónico": email,
      "Ciudad": whatsappText_(p.ciudad, 120, ""),
      "País": whatsappText_(p.pais, 80, "México"),
      "Procedencia": whatsappText_(p.procedencia, 60, "WhatsApp"),
      "Mensaje inicial": whatsappText_(p.mensaje, 2000, ""),
      "ESTATUS": status,
      "ASIGNADO A": seller,
      "ESTATUS WHATSAPP": waStatus,
      "Registrado por": whatsappText_(p.registrado_por, 80, "")
    };
    const headers = sh.getRange(1, 1, 1, sh.getLastColumn()).getDisplayValues()[0];
    sh.appendRow(headers.map(function(header) {
      return Object.prototype.hasOwnProperty.call(values, header) ? values[header] : "";
    }));
    return {status: "ok", ticket_id: ticket, asignado: seller};
  } finally {
    lock.releaseLock();
  }
}


/** Actualiza estatus y resultado de cierre de un lead WhatsApp. */
function updateWhatsappLead_(ss, p) {
  p = p || {};
  const ticket = String(p.ticket_id || "").trim();
  const status = String(p.estatus || "").trim();
  const result = String(p.cerrado_venta || "").trim().toUpperCase();
  if (!ticket) throw new Error("Falta el Ticket ID.");
  if (WHATSAPP_STATUSES.indexOf(status) === -1) throw new Error("Estatus no válido.");
  if (status === "Cerrado" && ["SI", "NO"].indexOf(result) === -1) throw new Error("Selecciona Con venta o Sin venta.");

  const sh = ss.getSheetByName(WHATSAPP_LEADS_SHEET);
  if (!sh || sh.getLastRow() < 2) throw new Error("No se encontró la hoja de Leads Whatsapp.");
  const lastCol = sh.getLastColumn();
  const headers = sh.getRange(1, 1, 1, lastCol).getDisplayValues()[0];
  const ticketCol = headers.indexOf("Ticket ID") + 1;
  const statusCol = headers.indexOf("ESTATUS") + 1;
  let resultCol = headers.indexOf("CERRADO CON VENTA") + 1;
  if (!ticketCol || !statusCol) throw new Error("Faltan columnas requeridas en la hoja.");
  if (!resultCol) { resultCol = lastCol + 1; sh.getRange(1, resultCol).setValue("CERRADO CON VENTA"); }

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const ids = sh.getRange(2, ticketCol, sh.getLastRow() - 1, 1).getDisplayValues().flat();
    const index = ids.indexOf(ticket);
    if (index < 0) throw new Error("No se encontró el lead solicitado.");
    const row = index + 2;
    sh.getRange(row, statusCol).setValue(status);
    sh.getRange(row, resultCol).setValue(status === "Cerrado" ? result : "");
    const color = status !== "Cerrado" ? "#ffffff" : (result === "SI" ? "#d9ead3" : "#f4cccc");
    sh.getRange(row, 1, 1, Math.max(sh.getLastColumn(), resultCol)).setBackground(color);
    return {status: "ok", ticket_id: ticket, estatus: status, cerrado_venta: status === "Cerrado" ? result : ""};
  } finally {
    lock.releaseLock();
  }
}
