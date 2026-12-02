const MODEL = process.env.GROQ_MODEL || 'openai/gpt-oss-120b';
const API_URL = 'https://api.groq.com/openai/v1/chat/completions';

const urgencyLevels = new Set(['BAJA', 'MEDIA', 'ALTA']);

function cleanText(value, field, maxLength = 2000) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new Error(field + ' debe ser texto.');
  return value.trim().slice(0, maxLength);
}

function normalizeLead(lead) {
  if (!lead || typeof lead !== 'object') throw new Error('Se requiere la información del cliente.');
  const name = cleanText(lead.name, 'name', 200);
  if (!name) throw new Error('name es obligatorio.');
  const daysInactive = Number(lead.daysInactive ?? 0);
  if (!Number.isFinite(daysInactive) || daysInactive < 0 || daysInactive > 3650) {
    throw new Error('daysInactive debe ser un número entre 0 y 3650.');
  }
  return {
    name,
    senderName: cleanText(lead.senderName, 'senderName', 100),
    company: cleanText(lead.company, 'company', 200) || 'No especificada',
    funnelStage: cleanText(lead.funnelStage, 'funnelStage', 100) || 'Nuevo',
    lastNote: cleanText(lead.lastNote, 'lastNote') || 'Sin nota registrada',
    daysInactive: Math.floor(daysInactive)
  };
}

function parseJsonResponse(text) {
  const normalized = String(text || '').trim();
  try {
    return JSON.parse(normalized);
  } catch (firstError) {
    const start = normalized.indexOf('{');
    const end = normalized.lastIndexOf('}');
    if (start >= 0 && end > start) return JSON.parse(normalized.slice(start, end + 1));
    throw firstError;
  }
}

function validateResult(result) {
  if (!result || typeof result !== 'object' || !urgencyLevels.has(result.urgencyLevel)) {
    throw new Error('El modelo devolvió una respuesta con formato no válido.');
  }
  for (const key of ['summary', 'nextAction', 'suggestedEmailDraft']) {
    if (typeof result[key] !== 'string' || !result[key].trim()) {
      throw new Error('El modelo devolvió una respuesta incompleta.');
    }
  }
  return {
    summary: result.summary.trim(),
    nextAction: result.nextAction.trim(),
    suggestedEmailDraft: result.suggestedEmailDraft.trim(),
    urgencyLevel: result.urgencyLevel
  };
}

export async function generateClientFollowUp(lead) {
  const clientData = normalizeLead(lead);
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error('GROQ_API_KEY no está configurada en el servidor.');

  const prompt = [
    'Eres un asesor comercial senior de Evobike México. Analiza el cliente del CRM y responde únicamente con un objeto JSON válido, sin markdown ni texto adicional.',
    'El JSON debe contener exactamente estas propiedades: summary (string), nextAction (string), suggestedEmailDraft (string), urgencyLevel (BAJA, MEDIA o ALTA).',
    'Datos del cliente:',
    JSON.stringify(clientData, null, 2),
    '',
    'Criterios:',
    '- Escribe en español mexicano, natural, directo y profesional.',
    '- summary: resumen ejecutivo de máximo 70 palabras.',
    '- nextAction: una acción concreta y ejecutable hoy.',
    '- suggestedEmailDraft: mensaje breve y personalizado para WhatsApp, no correo; sin inventar datos ni promesas.',
    '- IDENTIDAD DEL PROSPECTO: el nombre exacto del prospecto es el campo name. Debes usarlo tal cual al saludar; jamás inventes, sustituyas ni deduzcas otro nombre. Si name está vacío, no uses nombre (aunque actualmente es obligatorio).',
    '- IDENTIDAD DEL REMITENTE: el remitente autorizado es senderName. Si contiene un nombre, escribe exactamente "soy [senderName] de EVOBIKE México". No uses ningún otro nombre ni inventes uno.',
    '- Si senderName está vacío, usa exactamente "soy parte del equipo de EVOBIKE México". No inventes nombres de vendedores.',
    '- Usa únicamente la ciudad, empresa y demás datos que aparezcan en los campos recibidos. No confundas ciudad con empresa.',
    '- urgencyLevel: BAJA, MEDIA o ALTA según etapa, nota y días inactivo.'
  ].join('\n');

  const response = await fetch(API_URL, {
    method: 'POST',
    headers: {
      'Authorization': 'Bearer ' + apiKey,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      model: MODEL,
      messages: [
        { role: 'system', content: 'Devuelve solo JSON válido. No agregues bloques markdown.' },
        { role: 'user', content: prompt }
      ],
      response_format: { type: 'json_object' },
      temperature: 0.4,
      max_tokens: 900
    }),
    signal: AbortSignal.timeout(30000)
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    if (response.status === 429) {
      throw new Error('Se alcanzó el límite gratuito temporal de Groq. Espera un momento e inténtalo de nuevo.');
    }
    if (response.status === 401 || response.status === 403) {
      throw new Error('Groq rechazó la clave API. Revisa GROQ_API_KEY en las variables del servidor.');
    }
    console.error('Groq API error:', response.status, detail.slice(0, 1000));
    throw new Error('El servicio gratuito de IA no respondió correctamente (HTTP ' + response.status + ').');
  }

  const payload = await response.json();
  const content = payload?.choices?.[0]?.message?.content;
  if (!content) throw new Error('Groq no devolvió contenido.');
  try {
    return validateResult(parseJsonResponse(content));
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error('El modelo devolvió JSON inválido. Inténtalo de nuevo.');
    throw error;
  }
}
