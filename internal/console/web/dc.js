/* Meshport console – tiny template runtime with CSP-safe custom select.
 *
 * Renders admin.tpl.html from a plain values object. Supported template syntax:
 *   {{a.b.c}}               text / attribute interpolation (dotted paths only)
 *   <sc-for list="{{x}}" as="it">   repeat children for each item
 *   <sc-if value="{{x}}">   render children when x is truthy
 *   data-s="..."            inline style (applied through CSSOM, CSP-safe)
 *   data-on-<event>="{{f}}" event handler (click, change, submit, mouseenter…)
 *   <select data-options="x"> rendered as a custom combobox + floating popover
 *                             (desktop) or bottom sheet (mobile <= 720px).
 * Re-rendering diffs against the previous virtual tree, so focus, scroll and
 * input state survive live refreshes.
 */
(function () {
  'use strict';
  const RX = /\{\{\s*([^}]+?)\s*\}\}/g;
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const CHEV_D = 'M6 9l6 6 6-6';
  const CHECK_D = 'M5 12.5l4.5 4.5L19 7.5';
  const SEARCH_THRESHOLD = 9;
  const MOBILE_BP = 720;

  let nextSelectId = 1;
  let openMenu = null; // { close, sync, el, trigger, id }

  function lookup(scope, path) {
    if (path === 'true') return true;
    if (path === 'false') return false;
    const parts = path.split('.');
    let v = scope[parts[0]];
    for (let i = 1; i < parts.length && v != null; i++) v = v[parts[i]];
    return v;
  }
  function single(str) {
    const m = /^\{\{\s*([^}]+?)\s*\}\}$/.exec(str.trim());
    return m ? m[1] : null;
  }
  function interp(str) {
    if (str.indexOf('{{') < 0) return () => str;
    const parts = [];
    let last = 0;
    str.replace(RX, (m, p, off) => {
      if (off > last) parts.push(str.slice(last, off));
      parts.push({ p });
      last = off + m.length;
      return m;
    });
    if (last < str.length) parts.push(str.slice(last));
    return (sc) => {
      let out = '';
      for (const x of parts) {
        if (typeof x === 'string') out += x;
        else {
          const v = lookup(sc, x.p);
          if (v != null && v !== false) out += v;
        }
      }
      return out;
    };
  }

  // ---- SVG icon helper (DOM API, no innerHTML)
  function svgIcon(d, cls, size) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('width', String(size || 16));
    svg.setAttribute('height', String(size || 16));
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    if (cls) svg.setAttribute('class', cls);
    const p = document.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', d);
    svg.appendChild(p);
    return svg;
  }

  // ---- CSP-safe custom select portal & controller
  function closeOpenSelect(restoreFocus) {
    if (!openMenu) return;
    const m = openMenu;
    openMenu = null;
    m.close(!!restoreFocus);
  }

  function isMobileViewport() {
    return typeof window !== 'undefined' && window.innerWidth <= MOBILE_BP;
  }

  function openSelectMenu(wrap, btn, state) {
    if (openMenu && openMenu.trigger === btn) {
      closeOpenSelect(true);
      return;
    }
    closeOpenSelect(false);
    if (state.disabled || !state.opts.length) return;

    const mobile = isMobileViewport();
    const listId = state.id + '-list';
    const doc = document;
    let scrim = null;
    let surface = doc.createElement('div');
    let searchEl = null;
    let listEl = doc.createElement('div');
    let filtered = state.opts.slice();
    let activeIdx = Math.max(0, filtered.findIndex((o) => String(o.v) === state.value));
    let typeBuf = '';
    let typeTimer = 0;
    let closed = false;
    let prevOverflow = '';

    surface.className = mobile ? 'mp-cselect-sheet' : 'mp-cselect-menu';
    surface.setAttribute('data-mp-cselect', state.id);

    if (mobile) {
      scrim = doc.createElement('div');
      scrim.className = 'mp-cselect-scrim';
      scrim.addEventListener('click', () => closeOpenSelect(true));
      doc.body.appendChild(scrim);
      prevOverflow = doc.body.style.overflow;
      doc.body.style.overflow = 'hidden';

      const handle = doc.createElement('div');
      handle.className = 'mp-cselect-handle';
      surface.appendChild(handle);

      const titleText = state.label || '';
      if (titleText) {
        const titleEl = doc.createElement('div');
        titleEl.className = 'mp-cselect-title';
        titleEl.textContent = titleText;
        surface.appendChild(titleEl);
      }

      // Touch drag-down to dismiss (> 80px)
      let startY = null;
      let deltaY = 0;
      const onStart = (e) => {
        if (!e.touches || !e.touches.length) return;
        startY = e.touches[0].clientY;
        deltaY = 0;
      };
      const onMove = (e) => {
        if (startY == null || !e.touches || !e.touches.length) return;
        deltaY = Math.max(0, e.touches[0].clientY - startY);
        if (deltaY > 0) surface.style.transform = 'translateY(' + deltaY + 'px)';
      };
      const onEnd = () => {
        if (startY == null) return;
        startY = null;
        if (deltaY > 80) closeOpenSelect(true);
        else surface.style.transform = '';
      };
      const onCancel = () => {
        startY = null;
        deltaY = 0;
        surface.style.transform = '';
      };
      handle.addEventListener('touchstart', onStart, { passive: true });
      surface.addEventListener('touchmove', onMove, { passive: true });
      surface.addEventListener('touchend', onEnd, { passive: true });
      surface.addEventListener('touchcancel', onCancel, { passive: true });
    }

    if (state.opts.length >= SEARCH_THRESHOLD) {
      const sw = doc.createElement('div');
      sw.className = 'mp-cselect-search-wrap';
      searchEl = doc.createElement('input');
      searchEl.type = 'text';
      searchEl.className = 'mp-cselect-search';
      searchEl.placeholder = 'Filter…';
      searchEl.setAttribute('aria-label', 'Filter options');
      sw.appendChild(searchEl);
      surface.appendChild(sw);
    }

    listEl.id = listId;
    listEl.className = 'mp-cselect-list';
    listEl.setAttribute('role', 'listbox');
    if (state.label) listEl.setAttribute('aria-label', state.label);
    surface.appendChild(listEl);

    function optDomId(i) { return state.id + '-opt-' + i; }

    function setActive(idx, scroll) {
      if (!filtered.length) {
        activeIdx = -1;
        btn.removeAttribute('aria-activedescendant');
        return;
      }
      activeIdx = Math.max(0, Math.min(filtered.length - 1, idx));
      const nodes = listEl.querySelectorAll('.mp-cselect-opt');
      nodes.forEach((n, i) => {
        if (i === activeIdx) n.classList.add('is-active');
        else n.classList.remove('is-active');
      });
      const activeNode = nodes[activeIdx];
      if (activeNode) {
        btn.setAttribute('aria-activedescendant', activeNode.id);
        if (scroll && typeof activeNode.scrollIntoView === 'function') {
          activeNode.scrollIntoView({ block: 'nearest' });
        }
      }
    }

    function pickOption(o) {
      const val = String(o.v);
      closeOpenSelect(true);
      if (state.onChange) state.onChange({ target: { value: val }, currentTarget: { value: val } });
    }

    function renderOptions() {
      listEl.textContent = '';
      if (!filtered.length) {
        const empty = doc.createElement('div');
        empty.className = 'mp-cselect-empty';
        empty.textContent = '—';
        listEl.appendChild(empty);
        btn.removeAttribute('aria-activedescendant');
        return;
      }
      filtered.forEach((o, i) => {
        const b = doc.createElement('button');
        b.type = 'button';
        b.id = optDomId(i);
        b.className = 'mp-cselect-opt' + (i === activeIdx ? ' is-active' : '');
        b.setAttribute('role', 'option');
        const sel = String(o.v) === state.value;
        b.setAttribute('aria-selected', sel ? 'true' : 'false');
        const lbl = doc.createElement('span');
        lbl.className = 'mp-cselect-opt-label';
        lbl.textContent = String(o.label);
        b.appendChild(lbl);
        if (sel) b.appendChild(svgIcon(CHECK_D, 'mp-cselect-check', mobile ? 20 : 16));
        b.addEventListener('mouseenter', () => setActive(i, false));
        b.addEventListener('click', (e) => { e.stopPropagation(); pickOption(o); });
        listEl.appendChild(b);
      });
      if (activeIdx >= 0 && activeIdx < filtered.length) {
        btn.setAttribute('aria-activedescendant', optDomId(activeIdx));
      }
    }

    function position() {
      if (mobile || closed) return;
      const rect = btn.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const margin = 12;
      const offset = 6;
      const below = vh - rect.bottom - margin - offset;
      const above = rect.top - margin - offset;
      const flip = below < 200 && above > below;
      const avail = Math.max(120, Math.min(320, flip ? above : below));
      const minW = Math.max(rect.width, 180);
      const maxW = Math.min(360, vw - margin * 2);
      surface.style.minWidth = Math.min(minW, maxW) + 'px';
      surface.style.maxWidth = maxW + 'px';
      surface.style.maxHeight = avail + 'px';
      const menuW = Math.min(maxW, Math.max(minW, surface.offsetWidth || minW));
      let left = rect.left;
      if (left + menuW > vw - margin) left = vw - margin - menuW;
      if (left < margin) left = margin;
      surface.style.left = Math.round(left) + 'px';
      if (flip) {
        surface.classList.add('is-flipped');
        surface.style.top = 'auto';
        surface.style.bottom = Math.round(vh - rect.top + offset) + 'px';
      } else {
        surface.classList.remove('is-flipped');
        surface.style.bottom = 'auto';
        surface.style.top = Math.round(rect.bottom + offset) + 'px';
      }
    }

    function filterOpts(opts, query) {
      const q = (query || '').trim().toLowerCase();
      return q ? opts.filter((o) => String(o.label).toLowerCase().indexOf(q) >= 0 || String(o.v).toLowerCase().indexOf(q) >= 0) : opts.slice();
    }
    function optsKey(opts) {
      return opts.map((o) => String(o.v) + '\x00' + String(o.label)).join('\x01');
    }
    let lastOptsKey = optsKey(state.opts);
    function onSearch() {
      filtered = filterOpts(state.opts, searchEl.value);
      activeIdx = filtered.length ? 0 : -1;
      renderOptions();
      position();
    }
    if (searchEl) {
      searchEl.addEventListener('input', onSearch);
    }

    function onDocDown(e) {
      if (surface.contains(e.target) || wrap.contains(e.target) || (scrim && scrim.contains(e.target))) return;
      closeOpenSelect(false);
    }
    function onWinChange() { position(); }
    function onKey(e) {
      if (e.isComposing) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeOpenSelect(true);
        return;
      }
      if (e.key === 'Tab') {
        const hadSearch = e.target === searchEl;
        closeOpenSelect(hadSearch);
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        setActive(activeIdx + 1, true);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        setActive(activeIdx - 1, true);
        return;
      }
      if (e.key === 'Home') {
        e.preventDefault();
        e.stopPropagation();
        setActive(0, true);
        return;
      }
      if (e.key === 'End') {
        e.preventDefault();
        e.stopPropagation();
        setActive(filtered.length - 1, true);
        return;
      }
      if (e.key === 'Enter' || (e.key === ' ' && e.target !== searchEl)) {
        e.preventDefault();
        e.stopPropagation();
        if (activeIdx >= 0 && filtered[activeIdx]) pickOption(filtered[activeIdx]);
        return;
      }
      if (!searchEl && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        clearTimeout(typeTimer);
        typeBuf += e.key.toLowerCase();
        typeTimer = setTimeout(() => { typeBuf = ''; }, 500);
        const found = filtered.findIndex((o) => String(o.label).toLowerCase().indexOf(typeBuf) === 0);
        if (found >= 0) setActive(found, true);
      }
    }

    renderOptions();
    doc.body.appendChild(surface);
    btn.setAttribute('aria-expanded', 'true');
    btn.setAttribute('aria-controls', listId);
    position();

    const rafFn = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (f) => setTimeout(f, 0);
    rafFn(() => {
      if (closed) return;
      if (scrim) scrim.classList.add('is-open');
      surface.classList.add('is-open');
      const selNode = listEl.querySelector('[aria-selected="true"]');
      if (selNode && typeof selNode.scrollIntoView === 'function') selNode.scrollIntoView({ block: 'nearest' });
      if (searchEl && !mobile) {
        try { searchEl.focus({ preventScroll: true }); } catch (_) { /* ignore */ }
      }
    });

    doc.addEventListener('pointerdown', onDocDown, true);
    doc.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onWinChange);
    window.addEventListener('scroll', onWinChange, true);

    openMenu = {
      id: state.id,
      trigger: btn,
      el: surface,
      sync(nextState) {
        const nextKey = optsKey(nextState.opts);
        const prevVal = state.value;
        state = nextState;
        if (nextKey === lastOptsKey && prevVal === state.value) return;
        const activeVal = activeIdx >= 0 && filtered[activeIdx] ? String(filtered[activeIdx].v) : null;
        lastOptsKey = nextKey;
        filtered = filterOpts(state.opts, searchEl ? searchEl.value : '');
        const keepIdx = activeVal != null ? filtered.findIndex((o) => String(o.v) === activeVal) : -1;
        activeIdx = keepIdx >= 0 ? keepIdx : Math.max(0, Math.min(filtered.length - 1, activeIdx));
        renderOptions();
        position();
      },
      close(restoreFocus) {
        if (closed) return;
        closed = true;
        clearTimeout(typeTimer);
        doc.removeEventListener('pointerdown', onDocDown, true);
        doc.removeEventListener('keydown', onKey, true);
        window.removeEventListener('resize', onWinChange);
        window.removeEventListener('scroll', onWinChange, true);
        btn.setAttribute('aria-expanded', 'false');
        btn.removeAttribute('aria-controls');
        btn.removeAttribute('aria-activedescendant');
        if (mobile) doc.body.style.overflow = prevOverflow;
        if (scrim && scrim.parentNode) scrim.parentNode.removeChild(scrim);
        if (surface.parentNode) surface.parentNode.removeChild(surface);
        if (restoreFocus && typeof btn.focus === 'function') {
          try { btn.focus({ preventScroll: true }); } catch (_) { /* ignore */ }
        }
      },
    };
  }

  function createSelect(v) {
    const id = 'mp-cs-' + (nextSelectId++);
    const wrap = document.createElement('div');
    const isCompact = v.attrs && String(v.attrs.class || '').indexOf('mp-cselect-compact') >= 0;
    wrap.className = 'mp-cselect' + (isCompact ? ' mp-cselect-compact' : '');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mp-cselect-btn';
    btn.setAttribute('role', 'combobox');
    btn.setAttribute('aria-haspopup', 'listbox');
    btn.setAttribute('aria-expanded', 'false');
    const labelSpan = document.createElement('span');
    labelSpan.className = 'mp-cselect-label';
    btn.appendChild(labelSpan);
    btn.appendChild(svgIcon(CHEV_D, 'mp-cselect-chev', 16));
    wrap.appendChild(btn);

    const state = { id, value: '', opts: [], onChange: null, disabled: false, label: '' };
    wrap._mpSelect = state;
    wrap._mpBtn = btn;
    wrap._mpLabel = labelSpan;

    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openSelectMenu(wrap, btn, state);
    });
    btn.addEventListener('keydown', (e) => {
      if (state.disabled) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
        if (!openMenu || openMenu.trigger !== btn) {
          e.preventDefault();
          e.stopPropagation();
          openSelectMenu(wrap, btn, state);
        }
      }
    });

    updateSelect(wrap, v);
    v.el = wrap;
    return wrap;
  }

  function updateSelect(el, v) {
    const st = el._mpSelect;
    const btn = el._mpBtn;
    const labelSpan = el._mpLabel;
    if (!st) return;
    const isCompact = v.attrs && String(v.attrs.class || '').indexOf('mp-cselect-compact') >= 0;
    el.className = 'mp-cselect' + (isCompact ? ' mp-cselect-compact' : '');
    st.value = v.attrs.value != null ? String(v.attrs.value) : '';
    st.opts = v.opts || [];
    st.onChange = v.on && v.on.change ? v.on.change : null;
    st.disabled = v.attrs.disabled === 'true' || v.attrs.disabled === 'disabled' || v.attrs['aria-disabled'] === 'true';
    st.label = v.attrs['aria-label'] || '';
    if (st.label) btn.setAttribute('aria-label', st.label);
    else btn.removeAttribute('aria-label');
    if (st.disabled) {
      btn.setAttribute('disabled', 'disabled');
      btn.setAttribute('aria-disabled', 'true');
    } else {
      btn.removeAttribute('disabled');
      btn.removeAttribute('aria-disabled');
    }
    const sel = st.opts.find((o) => String(o.v) === st.value);
    const txt = sel ? String(sel.label) : (st.opts[0] ? String(st.opts[0].label) : '');
    labelSpan.textContent = txt || '—';
    labelSpan.className = 'mp-cselect-label' + (sel ? '' : ' mp-cselect-label-empty');
    if (openMenu && openMenu.id === st.id) openMenu.sync(st);
  }

  // ---- compile template DOM into render functions returning vnode arrays
  function compileChildren(node) {
    const fns = [];
    node.childNodes.forEach((ch) => {
      const f = compileNode(ch);
      if (f) fns.push(f);
    });
    return (sc, out) => { for (const f of fns) f(sc, out); };
  }
  function compileNode(n) {
    if (n.nodeType === 3) {
      const txt = n.nodeValue;
      if (!txt.trim() && txt.indexOf('\n') >= 0) return null;
      const f = interp(txt.replace(/\s*\n\s*/g, ' '));
      return (sc, out) => out.push({ text: f(sc) });
    }
    if (n.nodeType !== 1) return null;
    const tag = n.localName;
    if (tag === 'sc-for') {
      const list = single(n.getAttribute('list') || '');
      const as = n.getAttribute('as') || 'it';
      const kids = compileChildren(n);
      return (sc, out) => {
        const arr = lookup(sc, list);
        if (!arr || !arr.length) return;
        for (let i = 0; i < arr.length; i++) {
          const s2 = Object.create(sc);
          s2[as] = arr[i];
          kids(s2, out);
        }
      };
    }
    if (tag === 'sc-if') {
      const p = single(n.getAttribute('value') || '');
      const kids = compileChildren(n);
      return (sc, out) => { if (lookup(sc, p)) kids(sc, out); };
    }
    const ns = n.namespaceURI === SVG_NS ? n.namespaceURI : null;
    const attrs = [];
    const on = [];
    let style = null;
    let opts = null;
    for (const a of Array.from(n.attributes)) {
      if (a.name === 'data-s') style = interp(a.value);
      else if (a.name === 'data-options') opts = single(a.value) || a.value.trim();
      else if (a.name.indexOf('data-on-') === 0) on.push([a.name.slice(8), single(a.value)]);
      else attrs.push([a.name, interp(a.value)]);
    }
    if (tag === 'select' && opts) {
      return (sc, out) => {
        const v = { tag: 'select', customSelect: true, ns: null, attrs: {}, style: '', on: {}, kids: [], opts: [] };
        for (const [k, f] of attrs) v.attrs[k] = f(sc);
        for (const [ev, p] of on) {
          const fn = lookup(sc, p);
          if (typeof fn === 'function') v.on[ev] = fn;
        }
        const list = lookup(sc, opts) || [];
        v.opts = list.map((o) => ({ v: o.v, label: o.label }));
        out.push(v);
      };
    }
    const kids = compileChildren(tag === 'template' ? n.content : n);
    return (sc, out) => {
      const v = { tag, ns, attrs: {}, style: style ? style(sc) : '', on: {}, kids: [] };
      for (const [k, f] of attrs) v.attrs[k] = f(sc);
      for (const [ev, p] of on) {
        const fn = lookup(sc, p);
        if (typeof fn === 'function') v.on[ev] = fn;
      }
      if (opts) {
        const list = lookup(sc, opts) || [];
        for (const o of list) v.kids.push({ tag: 'option', ns: null, attrs: { value: String(o.v) }, style: '', on: {}, kids: [{ text: String(o.label) }] });
      } else kids(sc, v.kids);
      out.push(v);
    };
  }

  // ---- DOM patching
  const PROPS = { value: 1, checked: 1 };
  function create(v) {
    if (v.text != null) { v.el = document.createTextNode(v.text); return v.el; }
    if (v.customSelect) return createSelect(v);
    const el = v.ns ? document.createElementNS(v.ns, v.tag) : document.createElement(v.tag);
    v.el = el;
    el._on = {};
    update(el, null, v);
    for (const k of v.kids) el.appendChild(create(k));
    syncValue(el, v);
    return el;
  }
  function listener(e) {
    const fn = this._on && this._on[e.type === 'input' ? 'change' : e.type];
    if (e.type === 'submit') e.preventDefault();
    if (fn) fn(e);
  }
  function evName(tag, ev) {
    if (ev === 'change' && (tag === 'input' || tag === 'textarea')) return 'input';
    return ev;
  }
  function update(el, o, v) {
    const oa = o ? o.attrs : {};
    for (const k in v.attrs) {
      if (PROPS[k] && (v.tag === 'input' || v.tag === 'select' || v.tag === 'textarea')) continue;
      if (k === 'disabled') {
        const dis = v.attrs[k] === 'true' || v.attrs[k] === 'disabled';
        if (dis) el.setAttribute('disabled', 'disabled');
        else el.removeAttribute('disabled');
        continue;
      }
      if (oa[k] !== v.attrs[k]) {
        if (v.attrs[k] === '' && k === 'title') el.removeAttribute(k);
        else el.setAttribute(k, v.attrs[k]);
      }
    }
    for (const k in oa) {
      if (!(k in v.attrs)) el.removeAttribute(k);
    }
    if (!o || o.style !== v.style) el.style.cssText = v.style;
    for (const ev in v.on) {
      if (!el._on[ev]) el.addEventListener(evName(v.tag, ev), listener);
      el._on[ev] = v.on[ev];
    }
    for (const ev in el._on) if (!v.on[ev]) el._on[ev] = null;
  }
  function syncValue(el, v) {
    if ('value' in v.attrs && (v.tag === 'input' || v.tag === 'select' || v.tag === 'textarea')) {
      if (el.value !== v.attrs.value) el.value = v.attrs.value;
    }
  }
  function same(a, b) {
    if ((a.text != null) !== (b.text != null)) return false;
    if (a.text != null) return true;
    if (!!a.customSelect !== !!b.customSelect) return false;
    return a.tag === b.tag && a.ns === b.ns && (a.tag !== 'input' || a.attrs.type === b.attrs.type);
  }
  function patchKids(parent, olds, news) {
    const n = news.length;
    for (let i = 0; i < n; i++) {
      const o = olds[i];
      const v = news[i];
      if (!o) { parent.appendChild(create(v)); continue; }
      if (!same(o, v)) {
        if (o.customSelect && openMenu && o.el._mpSelect && openMenu.id === o.el._mpSelect.id) closeOpenSelect(false);
        const el = create(v);
        parent.replaceChild(el, o.el);
        continue;
      }
      v.el = o.el;
      if (v.text != null) { if (o.text !== v.text) o.el.nodeValue = v.text; continue; }
      if (v.customSelect) { updateSelect(o.el, v); continue; }
      update(o.el, o, v);
      patchKids(o.el, o.kids, v.kids);
      syncValue(o.el, v);
    }
    for (let i = n; i < olds.length; i++) {
      if (olds[i].customSelect && openMenu && olds[i].el._mpSelect && openMenu.id === olds[i].el._mpSelect.id) closeOpenSelect(false);
      if (olds[i].el.parentNode === parent) parent.removeChild(olds[i].el);
    }
  }

  // ---- public API
  const DC = {
    templates: {},
    closeSelect: () => closeOpenSelect(false),
    async load(url) {
      const res = await fetch(url, { credentials: 'same-origin', cache: 'no-cache' });
      if (!res.ok) throw new Error('template ' + res.status);
      const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
      doc.querySelectorAll('template[id]').forEach((tpl) => { DC.templates[tpl.id] = compileChildren(tpl.content); });
    },
    // mount returns a renderer: call render(templateName, values) on every change.
    mount(root) {
      let tree = [];
      let cur = null;
      return {
        render(name, vals) {
          const tpl = DC.templates[name];
          if (!tpl) return;
          if (cur !== name) { closeOpenSelect(false); root.textContent = ''; tree = []; cur = name; }
          const out = [];
          tpl(vals, out);
          patchKids(root, tree, out);
          tree = out;
          if (openMenu && openMenu.trigger && !openMenu.trigger.isConnected) closeOpenSelect(false);
        },
      };
    },
  };
  if (typeof window !== 'undefined') window.DC = DC;
})();
