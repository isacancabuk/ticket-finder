import { apiFetch } from "../api";

/** /api/event-prep çağrıları; hata olursa backend'in mesajıyla Error fırlatır */
async function call(path, { method = "GET", body } = {}) {
  const res = await apiFetch(`/event-prep${path}`, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `HTTP ${res.status}`);
    err.status = res.status;
    err.code = data.code;
    throw err;
  }
  return data;
}

export const eventPrepApi = {
  search: (q) => call(`/tixstock/search?q=${encodeURIComponent(q)}`).then((d) => d.events),
  options: () => call("/tixstock/options"),
  preview: (eventId) => call(`/tixstock/events/${encodeURIComponent(eventId)}`),
  list: () => call("/templates").then((d) => d.templates),
  get: (id) => call(`/templates/${id}`),
  create: (body) => call("/templates", { method: "POST", body }),
  save: (id, body) => call(`/templates/${id}`, { method: "PUT", body }),
  addEvent: (id, tixstockEventId) => call(`/templates/${id}/events`, { method: "POST", body: { tixstockEventId } }),
  removeEvent: (id, eventId) => call(`/templates/${id}/events/${eventId}`, { method: "DELETE" }),
  copy: (id, body) => call(`/templates/${id}/copy`, { method: "POST", body }),
  archive: (id) => call(`/templates/${id}/archive`, { method: "POST" }),
  /** Haritadan seçim: gömülecek SVG + şekil → section eşlemesi */
  templateMap: (id, { candidate = false } = {}) => call(`/templates/${id}/map${candidate ? "?candidate=1" : ""}`),
  /** TixStock'taki son hali okur (şablona dokunmaz) → şablon, changes ile */
  checkTixstock: (id) => call(`/templates/${id}/check-tixstock`, { method: "POST" }),
  /** "Değişiklikleri al" → { template, newCategories } */
  applyTixstock: (id) => call(`/templates/${id}/apply-tixstock`, { method: "POST" }),
  useCandidateMap: (id) => call(`/templates/${id}/use-candidate-map`, { method: "POST" }),
  /** Harita SVG'si → <img> için blob URL (script çalışmaz) */
  async mapUrl(mapId) {
    const res = await apiFetch(`/event-prep/maps/${mapId}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return URL.createObjectURL(await res.blob());
  },
};
