// The optional "Explain with AI" feature in the details panel. It only exists when the server was started with --ai.
// Clicking the button never sends anything: it asks the server for the exact text, shows it in a dialog, and only the
// "Send" button there sends that same text (by the one-time id the server gave us). The answer is shown as plain text.
import { h } from './dom.js';
import { post } from './api.js';

const keyOf = (d) => `${d.sheet}:${d.r}:${d.c}`;

// the button, or nothing when AI is off or the selected cell has no formula
export function aiButton(d, A) {
  if (!A.S.overview.ai || !d.formula) return null;
  return h('div', { class: 'row-actions' }, h('button', { class: 'btn small', onclick: (e) => openPreview(d, A, e.currentTarget) }, 'Explain with AI…'));
}

// the answer box, if there is an answer for this cell
export function aiAnswer(d, A) {
  const a = A.S.ai;
  if (!a || !d.formula || a.key !== keyOf(d)) return null;
  return h('div', { class: 'aibox' },
    h('div', { class: 'ai-h' }, `AI explanation (from ${a.provider}). AI can be wrong.`),
    h('div', { class: 'ai-t' }, a.answer));
}

async function openPreview(d, A, opener) {
  let p;
  try { p = await post('/api/ai/preview', { sheet: d.sheet, r: d.r, c: d.c }); } catch (e) { A.toast('Could not prepare the message: ' + e.message); return; }
  openDialog(p, d, A, opener);
}

function openDialog(p, d, A, opener) {
  const msg = h('div', { class: 'ai-msg', role: 'status' });
  const sendBtn = h('button', { class: 'btn primary', onclick: send }, 'Send');
  const cancelBtn = h('button', { class: 'btn', onclick: close }, 'Cancel');
  const dialog = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'ai-title', tabindex: '-1' },
    h('h2', { id: 'ai-title' }, `This exact text will be sent to ${p.provider}. Nothing else from your workbook is sent.`),
    h('div', { class: 'p-sub' }, `${p.bytes.toLocaleString()} bytes`),
    h('pre', { class: 'ai-pre' }, p.text),
    msg,
    h('div', { class: 'acts' }, sendBtn, cancelBtn));
  const back = h('div', { class: 'modal-back' }, dialog);
  let busy = false;

  function close() { document.removeEventListener('keydown', onKey, true); back.remove(); if (opener && opener.isConnected) opener.focus(); }
  function onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (!busy) close(); return; }
    if (e.key !== 'Tab') return;
    const f = [...dialog.querySelectorAll('button')].filter((b) => !b.disabled);
    if (!f.length) { e.preventDefault(); return; }
    const first = f[0], last = f[f.length - 1];
    if (!dialog.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
    else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
  async function send() {
    if (busy) return;
    busy = true; sendBtn.disabled = true; cancelBtn.disabled = true; msg.textContent = 'Sending…';
    try {
      const a = await post('/api/ai/send', { id: p.id });
      A.S.ai = { key: keyOf(d), answer: a.answer, provider: a.provider };
      close(); A.repaintSide();
    } catch (e) { busy = false; cancelBtn.disabled = false; msg.textContent = 'Could not get an answer: ' + e.message + ' (nothing more was sent). Close this and try again.'; }
  }
  back.addEventListener('mousedown', (e) => { if (e.target === back && !busy) close(); });
  document.addEventListener('keydown', onKey, true);
  document.body.appendChild(back);
  cancelBtn.focus();
}
