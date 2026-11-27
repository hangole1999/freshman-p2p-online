/** Accessible, local-only select presentation. The hidden select remains the form model. */
export const SELECT_VERSION = '1.0.0';
const installations = new WeakMap();
let sequence = 0;
const normalized = value => value.normalize('NFKC').toLocaleLowerCase();
const handledKeys = new Set(['ArrowDown', 'ArrowUp', 'Home', 'End', 'PageDown', 'PageUp', 'Enter', ' ']);

export function installSelectControls({ root = globalThis.document, theme = 'default' } = {}) {
  if (!root) return { refresh() {}, destroy() {} };
  if (installations.has(root)) return installations.get(root);
  const doc = root.nodeType === 9 ? root : root.ownerDocument;
  const win = doc.defaultView;
  const controllers = new Map();
  let active = null, queued = false, destroyed = false;
  const later = callback => win.queueMicrotask(callback);
  const contains = node => node.isConnected && (root.nodeType === 9 || root.contains(node));

  function make(native) {
    const id = `hselect-${++sequence}`;
    const original = { tabindex: native.getAttribute('tabindex'), ariaHidden: native.getAttribute('aria-hidden') };
    const wrapper = doc.createElement('span');
    wrapper.className = 'hselect';
    wrapper.dataset.hselectControl = SELECT_VERSION;
    wrapper.dataset.hselectTheme = theme;
    const label = doc.createElement('span');
    label.id = `${id}-label`; label.className = 'hselect-label';
    const trigger = doc.createElement('button');
    trigger.type = 'button'; trigger.className = 'hselect-trigger'; trigger.id = `${id}-trigger`;
    trigger.setAttribute('role', 'combobox');
    trigger.setAttribute('aria-haspopup', 'listbox');
    trigger.setAttribute('aria-controls', `${id}-list`);
    trigger.setAttribute('aria-expanded', 'false');
    if (original.tabindex !== null) trigger.setAttribute('tabindex', original.tabindex);
    const text = doc.createElement('span'); text.className = 'hselect-value';
    const arrow = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
    arrow.setAttribute('viewBox', '0 0 20 20'); arrow.setAttribute('aria-hidden', 'true');
    arrow.classList.add('hselect-arrow');
    const path = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'm5 7.5 5 5 5-5'); arrow.append(path);
    trigger.append(text, arrow);
    const panel = doc.createElement('div');
    panel.className = 'hselect-panel'; panel.id = `${id}-list`; panel.hidden = true;
    panel.setAttribute('role', 'listbox'); panel.setAttribute('aria-labelledby', label.id);
    panel.setAttribute('popover', 'manual');
    const error = doc.createElement('span'); error.className = 'hselect-error'; error.id = `${id}-error`;
    error.setAttribute('role', 'alert'); error.hidden = true;
    wrapper.append(label, trigger, panel, error); native.after(wrapper);
    native.classList.add('hselect-native');
    native.setAttribute('tabindex', '-1'); native.setAttribute('aria-hidden', 'true');
    let open = false, closingTimer = null, index = -1, signature = '', rows = [], options = [];
    let buffer = '', typedAt = 0, invalid = false;
    const hooks = [], optionHooks = new Set();
    const c = { native, wrapper, trigger, refresh: sync, destroy: dispose, close, position };

    function labelText() {
      const explicit = native.getAttribute('aria-label');
      if (explicit) return explicit;
      const refs = native.getAttribute('aria-labelledby');
      if (refs) return refs.split(/\s+/).map(ref => doc.getElementById(ref)?.textContent || '').join(' ').trim();
      return Array.from(native.labels || []).map(node => {
        const copy = node.cloneNode(true);
        copy.querySelectorAll('select,.hselect,button').forEach(item => item.remove());
        return copy.textContent.trim();
      }).join(' ').trim() || native.title || native.name || 'Select';
    }
    function disabled(option) {
      return option.hidden || option.disabled || (option.parentElement?.tagName === 'OPTGROUP' && (option.parentElement.disabled || option.parentElement.hidden));
    }
    function enabled() { return options.map((option, i) => disabled(option) ? -1 : i).filter(i => i >= 0); }
    function highlight(next) {
      index = next;
      rows.forEach((row, i) => row.toggleAttribute('data-active', i === index));
      if (open && rows[index]) {
        trigger.setAttribute('aria-activedescendant', rows[index].id);
        const row = rows[index], top = row.offsetTop, bottom = top + row.offsetHeight;
        if (top < panel.scrollTop) panel.scrollTop = top;
        else if (bottom > panel.scrollTop + panel.clientHeight) panel.scrollTop = bottom - panel.clientHeight;
      } else trigger.removeAttribute('aria-activedescendant');
    }
    function position() {
      if (!open) return;
      if (!contains(native) || trigger.getBoundingClientRect().width === 0) { close(false); return; }
      const rect = trigger.getBoundingClientRect(), viewport = win.visualViewport;
      const leftEdge = viewport?.offsetLeft || 0, topEdge = viewport?.offsetTop || 0;
      const width = viewport?.width || win.innerWidth, height = viewport?.height || win.innerHeight;
      const panelWidth = Math.min(Math.max(rect.width, 168), width - 16);
      const below = topEdge + height - rect.bottom - 10, above = rect.top - topEdge - 10;
      const upward = below < 220 && above > below;
      const available = Math.max(44, Math.min(320, upward ? above : below));
      panel.style.width = `${panelWidth}px`;
      panel.style.maxHeight = `${available}px`;
      panel.style.left = `${Math.max(leftEdge + 8, Math.min(rect.left, leftEdge + width - panelWidth - 8))}px`;
      panel.style.top = `${upward ? Math.max(topEdge + 8, rect.top - Math.min(panel.scrollHeight, available) - 6) : rect.bottom + 6}px`;
      panel.dataset.side = upward ? 'above' : 'below';
    }
    function show() {
      sync();
      if (trigger.disabled || wrapper.hidden || open) return;
      if (active && active !== c) active.close(false);
      if (closingTimer !== null) { win.clearTimeout(closingTimer); closingTimer = null; }
      active = c; open = true; panel.hidden = false;
      trigger.setAttribute('aria-expanded', 'true');
      wrapper.setAttribute('data-open', '');
      try { if (panel.showPopover && !panel.matches(':popover-open')) panel.showPopover(); } catch { /* Local positioned fallback. */ }
      panel.setAttribute('data-open', '');
      const list = enabled();
      highlight(list.includes(native.selectedIndex) ? native.selectedIndex : (list[0] ?? -1));
      position(); trigger.focus({ preventScroll: true });
    }
    function close(restoreFocus = false) {
      if (!open) return;
      open = false; if (active === c) active = null;
      trigger.setAttribute('aria-expanded', 'false'); trigger.removeAttribute('aria-activedescendant');
      wrapper.removeAttribute('data-open'); panel.removeAttribute('data-open'); buffer = '';
      const hide = () => {
        if (open) return;
        try { if (panel.hidePopover && panel.matches(':popover-open')) panel.hidePopover(); } catch { /* Already detached. */ }
        panel.hidden = true; closingTimer = null;
      };
      if (win.matchMedia?.('(prefers-reduced-motion: reduce)').matches) hide();
      else closingTimer = win.setTimeout(hide, 130);
      if (restoreFocus && trigger.isConnected && !trigger.disabled) trigger.focus({ preventScroll: true });
    }
    function choose(next) {
      const option = native.options[next];
      if (!open || !option || disabled(option) || trigger.disabled) return;
      const before = Array.from(native.options).filter(option => option.selected).map(o => o.index).join(',');
      if (native.multiple) option.selected = !option.selected;
      else native.selectedIndex = next;
      sync();
      const after = Array.from(native.options).filter(option => option.selected).map(o => o.index).join(',');
      if (!native.multiple) close(true);
      if (before !== after) {
        native.dispatchEvent(new win.Event('input', { bubbles: true }));
        native.dispatchEvent(new win.Event('change', { bubbles: true }));
      }
      if (contains(native)) sync();
    }
    function sync() {
      if (!contains(native)) return;
      options = Array.from(native.options);
      for (const option of optionHooks) if (!options.includes(option)) { delete option.selected; optionHooks.delete(option); }
      const selectedProperty = Object.getOwnPropertyDescriptor(win.HTMLOptionElement.prototype, 'selected');
      for (const option of options) if (!Object.hasOwn(option, 'selected') && selectedProperty?.get && selectedProperty?.set) {
        Object.defineProperty(option, 'selected', {
          configurable: true, enumerable: selectedProperty.enumerable,
          get() { return selectedProperty.get.call(this); },
          set(value) { selectedProperty.set.call(this, value); sync(); },
        }); optionHooks.add(option);
      }
      trigger.disabled = native.matches(':disabled');
      wrapper.hidden = native.hidden || native.style.display === 'none';
      trigger.setAttribute('aria-required', String(native.required));
      if (native.validity.valid) invalid = false;
      trigger.setAttribute('aria-invalid', invalid ? 'true' : native.getAttribute('aria-invalid') || 'false');
      const described = native.getAttribute('aria-describedby');
      error.hidden = !invalid;
      if (invalid) error.textContent = native.validationMessage;
      const descriptions = [described,invalid ? error.id : ''].filter(Boolean).join(' ');
      if (descriptions) trigger.setAttribute('aria-describedby', descriptions); else trigger.removeAttribute('aria-describedby');
      const name = labelText();
      if (label.textContent !== name) label.textContent = name;
      trigger.setAttribute('aria-labelledby', label.id);
      const value = Array.from(native.options).filter(option => option.selected).map(o => o.label).join(', ') || native.getAttribute('data-placeholder') || '—';
      if (text.textContent !== value) text.textContent = value;
      const nextSignature = JSON.stringify(options.map(o => [o.label, o.value, disabled(o), o.hidden, o.selected, o.parentElement?.label || '']));
      if (signature !== nextSignature) {
        signature = nextSignature; panel.replaceChildren(); rows = []; let group = null;
        options.forEach((option, i) => {
          if (option.parentElement?.tagName === 'OPTGROUP' && option.parentElement !== group) {
            group = option.parentElement;
            const heading = doc.createElement('div'); heading.className = 'hselect-group'; heading.textContent = group.label;
            heading.setAttribute('role', 'presentation'); panel.append(heading);
          }
          const row = doc.createElement('div'); row.className = 'hselect-option'; row.id = `${id}-option-${i}`;
          row.setAttribute('role', 'option'); row.setAttribute('aria-selected', String(option.selected));
          row.setAttribute('aria-disabled', String(disabled(option))); row.hidden = option.hidden;
          row.textContent = option.label; row.dataset.index = String(i); rows.push(row); panel.append(row);
        });
      }
      if (native.multiple) panel.setAttribute('aria-multiselectable', 'true'); else panel.removeAttribute('aria-multiselectable');
      if (open && (trigger.disabled || wrapper.hidden)) close(false);
      if (open) {
        const list = enabled(); highlight(list.includes(index) ? index : (list[0] ?? -1)); position();
      }
    }
    function onKey(event) {
      if (event.target !== trigger) return;
      if (event.key === 'Tab') { close(false); return; }
      if (event.key === 'Escape' && open) {
        event.preventDefault(); event.stopImmediatePropagation(); close(true); return;
      }
      const printable = event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey;
      if (!handledKeys.has(event.key) && !printable) return;
      event.preventDefault(); event.stopImmediatePropagation();
      if (event.key === 'Enter' || event.key === ' ') {
        if (open) choose(index); else show(); return;
      }
      if (event.altKey && event.key === 'ArrowUp') { close(true); return; }
      if (!open) show();
      const list = enabled(); if (!list.length) return;
      if (event.key === 'Home') highlight(list[0]);
      else if (event.key === 'End') highlight(list.at(-1));
      else if (['ArrowDown','ArrowUp','PageDown','PageUp'].includes(event.key)) {
        const step = event.key.includes('Down') ? 1 : -1;
        const distance = event.key.startsWith('Page') ? 5 : 1;
        highlight(list[Math.max(0, Math.min(list.length - 1, list.indexOf(index) + step * distance))]);
      } else if (printable) {
        const now = Date.now(); buffer = now - typedAt > 650 ? event.key : buffer + event.key; typedAt = now;
        const same = Array.from(buffer).every(char => char === buffer[0]);
        const query = normalized(same ? buffer[0] : buffer);
        const ordered = [...list.filter(i => i > index), ...list.filter(i => i <= index)];
        const found = ordered.find(i => normalized(options[i].label).startsWith(query));
        if (found !== undefined) highlight(found);
      }
    }
    function onTrigger(event) { event.preventDefault(); event.stopPropagation(); if (open) close(true); else show(); }
    function onPanelDown(event) { event.preventDefault(); event.stopPropagation(); }
    function onPanelClick(event) {
      const row = event.target.closest('.hselect-option');
      if (!row || !panel.contains(row)) return;
      event.preventDefault(); event.stopPropagation(); choose(Number(row.dataset.index));
    }
    function onPointerMove(event) {
      const row = event.target.closest('.hselect-option');
      if (row && panel.contains(row) && row.getAttribute('aria-disabled') !== 'true') highlight(Number(row.dataset.index));
    }
    function onNativeChange() { sync(); }
    function onInvalid(event) { event.preventDefault(); invalid = true; sync(); trigger.focus({preventScroll:true}); }
    function preventNative(event) { event.preventDefault(); event.stopImmediatePropagation(); }
    function dispose() {
      close(false); if (closingTimer !== null) win.clearTimeout(closingTimer);
      try { if (panel.matches(':popover-open')) panel.hidePopover?.(); } catch { /* Detached. */ }
      trigger.removeEventListener('click', onTrigger); panel.removeEventListener('pointerdown', onPanelDown);
      panel.removeEventListener('click', onPanelClick); panel.removeEventListener('pointermove', onPointerMove);
      doc.removeEventListener('keydown', onKey, true);
      native.removeEventListener('input', onNativeChange); native.removeEventListener('change', onNativeChange);
      native.removeEventListener('invalid', onInvalid);
      native.removeEventListener('click', preventNative); native.classList.remove('hselect-native');
      for (const [key, value] of [['tabindex', original.tabindex], ['aria-hidden', original.ariaHidden]]) {
        if (value === null) native.removeAttribute(key); else native.setAttribute(key, value);
      }
      hooks.forEach(key => { delete native[key]; });
      optionHooks.forEach(option => { delete option.selected; }); optionHooks.clear();
      wrapper.remove(); controllers.delete(native);
    }
    trigger.addEventListener('click', onTrigger); panel.addEventListener('pointerdown', onPanelDown);
    panel.addEventListener('click', onPanelClick); panel.addEventListener('pointermove', onPointerMove);
    doc.addEventListener('keydown', onKey, true);
    native.addEventListener('input', onNativeChange); native.addEventListener('change', onNativeChange);
    native.addEventListener('invalid', onInvalid);
    native.addEventListener('click', preventNative);
    if (!Object.hasOwn(native, 'focus')) {
      Object.defineProperty(native, 'focus', {configurable:true, value(options){trigger.focus(options)}}); hooks.push('focus');
    }
    for (const key of ['value','selectedIndex']) {
      const descriptor = Object.getOwnPropertyDescriptor(win.HTMLSelectElement.prototype, key);
      if (Object.hasOwn(native, key) || !descriptor?.get || !descriptor?.set) continue;
      Object.defineProperty(native, key, {
        configurable: true, enumerable: descriptor.enumerable,
        get() { return descriptor.get.call(this); },
        set(value) { descriptor.set.call(this, value); sync(); },
      }); hooks.push(key);
    }
    sync(); return c;
  }

  function refresh() {
    if (destroyed) return;
    for (const c of controllers.values()) {
      if (!contains(c.native) || !c.wrapper.isConnected) c.destroy(); else c.refresh();
    }
    const selects = [...root.querySelectorAll('select')];
    if (root.tagName === 'SELECT') selects.unshift(root);
    for (const select of selects) if (!controllers.has(select) && !select.closest('[data-native-select-optout]')) {
      controllers.set(select, make(select));
    }
  }
  function schedule() {
    if (queued || destroyed) return;
    queued = true; later(() => { queued = false; refresh(); });
  }
  function hasSelect(node) {
    return node.nodeType === 1 && (node.matches('select,option,optgroup') || !!node.querySelector('select'));
  }
  const observer = new win.MutationObserver(records => {
    if (records.some(record => {
      const target = record.target.nodeType === 1 ? record.target : record.target.parentElement;
      if (target?.closest('[data-hselect-control]')) return false;
      if (target?.matches('select,option,optgroup,fieldset') || target?.closest('select,label')) return true;
      if (record.type === 'attributes' && target === doc.documentElement) return true;
      return record.type === 'childList' && [...record.addedNodes,...record.removedNodes].some(hasSelect);
    })) schedule();
  });
  function outside(event) { if (active && !active.wrapper.contains(event.target)) active.close(false); }
  function onLabel(event) {
    const label = event.target.closest?.('label');
    const select = label?.control, c = controllers.get(select);
    if (c && !c.wrapper.contains(event.target)) {
      event.preventDefault(); event.stopPropagation(); c.trigger.focus({ preventScroll: true }); c.trigger.click();
    }
  }
  function onReset() { schedule(); }
  function reposition() { active?.position(); }
  function onDialogClose(event) { if (active?.native.closest('dialog') === event.target) active.close(false); }
  const api = {
    refresh,
    destroy() {
      destroyed = true; observer.disconnect();
      for (const c of [...controllers.values()]) c.destroy();
      doc.removeEventListener('pointerdown', outside, true); doc.removeEventListener('click', onLabel, true);
      doc.removeEventListener('reset', onReset, true); doc.removeEventListener('close', onDialogClose, true);
      win.removeEventListener('resize', reposition); win.removeEventListener('scroll', reposition, true);
      win.visualViewport?.removeEventListener('resize', reposition);
      win.visualViewport?.removeEventListener('scroll', reposition); installations.delete(root);
    },
  };
  installations.set(root, api);
  refresh();
  observer.observe(root, { childList: true, subtree: true, attributes: true, characterData: true,
    attributeFilter: ['disabled','hidden','class','style','value','selected','label','required','multiple','size','tabindex','aria-label','aria-labelledby','aria-describedby','aria-invalid','lang','dir'] });
  doc.addEventListener('pointerdown', outside, true); doc.addEventListener('click', onLabel, true);
  doc.addEventListener('reset', onReset, true); doc.addEventListener('close', onDialogClose, true);
  win.addEventListener('resize', reposition); win.addEventListener('scroll', reposition, true);
  win.visualViewport?.addEventListener('resize', reposition); win.visualViewport?.addEventListener('scroll', reposition);
  return api;
}
