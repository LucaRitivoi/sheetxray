// Remembers small choices (the welcome was seen, a tip was closed) in this browser only. Some browsers block or
// throw on storage (private windows, strict settings), so every access is wrapped: a failure just means "not remembered",
// never an error on screen.

export function load(key) { try { return localStorage.getItem(key); } catch (e) { return null; } }
export function save(key, value) { try { localStorage.setItem(key, String(value)); return true; } catch (e) { return false; } }
export function forget(key) { try { localStorage.removeItem(key); return true; } catch (e) { return false; } }
export const KEYS = { welcome: 'sheetxray.welcome.v1', tip: (view) => `sheetxray.tip.${view}.v1` };
