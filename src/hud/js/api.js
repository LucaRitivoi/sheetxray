// Talks to the local sheetxray server. Every request carries the x-sheetxray header the server requires.

const HEADERS = { 'x-sheetxray': '1' };

async function handle(res) {
  let body = null;
  try { body = await res.json(); } catch (e) { /* not json */ }
  if (!res.ok) throw new Error((body && body.error) || `request failed (${res.status})`);
  return body;
}
export const get = (path) => fetch(path, { headers: HEADERS, cache: 'no-store' }).then(handle);
export const post = (path, data) => fetch(path, { method: 'POST', headers: { ...HEADERS, 'content-type': 'application/json' }, body: JSON.stringify(data) }).then(handle);
export const qs = (o) => Object.entries(o).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
