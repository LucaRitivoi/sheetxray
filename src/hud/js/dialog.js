// One small accessible popup used by the welcome card and the help: focus moves in and is kept inside, Escape and a
// click on the dim background close it, and focus returns to what opened it.
import { h } from './dom.js';

let open = null;

export function closeDialog() { if (open) open.close(); }

/** render(dialog, api) fills the dialog; api.close() closes it. onClose runs once however it was closed. */
export function openDialog({ label, wide = false, onClose = null }, render) {
  closeDialog();
  const opener = document.activeElement;
  const dialog = h('div', { class: 'modal' + (wide ? ' wide' : ''), role: 'dialog', 'aria-modal': 'true', 'aria-label': label, tabindex: '-1' });
  const back = h('div', { class: 'modal-back' }, dialog);
  let closed = false;
  const api = {
    dialog,
    close() {
      if (closed) return; closed = true; open = null;
      document.removeEventListener('keydown', onKey, true); back.remove();
      if (opener && opener.isConnected && opener.focus) opener.focus();
      if (onClose) onClose();
    },
  };
  function onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); api.close(); return; }
    if (e.key !== 'Tab') return;
    const f = [...dialog.querySelectorAll('button, summary, a[href], input')].filter((b) => !b.disabled);
    if (!f.length) { e.preventDefault(); return; }
    const first = f[0], last = f[f.length - 1];
    if (!dialog.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
    else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
  back.addEventListener('mousedown', (e) => { if (e.target === back) api.close(); });
  render(dialog, api);
  document.addEventListener('keydown', onKey, true);
  document.body.appendChild(back);
  open = api;
  const primary = dialog.querySelector('.btn.primary') || dialog.querySelector('button');
  (primary || dialog).focus();
  return api;
}
