const canvas = document.getElementById('canvas');
const wiresSvg = document.getElementById('wires');
const codePanel = document.getElementById('codePanel');
const codeText = document.getElementById('codeText');
const toastEl = document.getElementById('toast');

const btnComponentsView = document.getElementById('btnComponentsView');
const btnCodeView = document.getElementById('btnCodeView');
const btnStart = document.getElementById('btnStart');
const btnStop = document.getElementById('btnStop');
const btnClear = document.getElementById('btnClear');
const btnCopy = document.getElementById('btnCopy');
const btnDownload = document.getElementById('btnDownload');

/** Digital pins 2–13 (Arduino Uno). */
const DIGITAL_PINS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13];

const state = {
  running: false,
  parts: /** @type {Array<{id:string, kind:'uno'|'led'|'button', x:number, y:number}>} */ ([]),
  seq: 1,
  connections: /** @type {Array<{id:string, a:{partId:string,pin:string}, b:{partId:string,pin:string}}>} */ ([]),
  wiring: {
    activePin: /** @type {null|{partId:string,pin:string}} */ (null),
    ghostTo: /** @type {null|{x:number,y:number}} */ (null),
  },
  listenersInstalled: false,
};

function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add('is-visible');
  window.clearTimeout(showToast._t);
  showToast._t = window.setTimeout(() => toastEl.classList.remove('is-visible'), 2200);
}

function setView(mode) {
  const isCode = mode === 'code';
  btnComponentsView.classList.toggle('is-active', !isCode);
  btnCodeView.classList.toggle('is-active', isCode);
  codePanel.classList.toggle('is-hidden', !isCode);
}

btnComponentsView.addEventListener('click', () => setView('components'));
btnCodeView.addEventListener('click', () => setView('code'));

btnCopy.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(codeText.value);
    showToast('Copied code to clipboard.');
  } catch {
    showToast('Copy failed (browser blocked clipboard).');
  }
});

// Auto-download Arduino code when button is clicked
btnDownload.addEventListener('click', () => {
  const code = codeText.value;
  if (!code || code.includes('Drag components')) {
    showToast('Add components to generate code first.');
    return;
  }
  
  // Create blob and download
  const blob = new Blob([code], { type: 'text/plain' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'arduino_circuit.ino';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  
  showToast('Downloaded arduino_circuit.ino');
});

// ----- Task 2: Pin configuration (Dynamic) -----
const pinConfigContainer = document.querySelector('.palette__pins');

function getUsedPins() {
  return state.parts
    .filter((p) => (p.kind === 'led' || p.kind === 'button') && typeof p.assignedPin === 'number')
    .map((p) => p.assignedPin);
}

function getNextAvailablePin(preferred) {
  const used = getUsedPins();
  // If preferred is valid and not used, take it
  if (preferred && DIGITAL_PINS.includes(preferred) && !used.includes(preferred)) {
    return preferred;
  }
  // Otherwise find first free
  return DIGITAL_PINS.find((p) => !used.includes(p)) ?? null;
}

function renderPinConfigPanel() {
  // Create or reuse list container
  let list = document.getElementById('pinList');
  if (!list) {
    // Clear old static content if present (first run)
    const oldRows = pinConfigContainer.querySelectorAll('.pinRow');
    oldRows.forEach((r) => r.remove());

    list = document.createElement('div');
    list.id = 'pinList';
    pinConfigContainer.appendChild(list);
  }

  list.innerHTML = '';

  const configurableParts = state.parts.filter((p) => p.kind === 'led' || p.kind === 'button');

  if (configurableParts.length === 0) {
    const msg = document.createElement('div');
    msg.style.fontSize = '13px';
    msg.style.color = 'var(--muted)';
    msg.style.marginTop = '8px';
    msg.textContent = 'No configurable components.';
    list.appendChild(msg);
    return;
  }

  // Sort by ID to keep order stable
  configurableParts.sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));

  for (const part of configurableParts) {
    const row = document.createElement('div');
    row.className = 'pinRow';

    const label = document.createElement('label');
    label.className = 'pinRow__label';
    const displayName = part.kind === 'led' ? 'LED' : 'Button';
    // Show ID number (e.g. led1 -> 1)
    const num = part.id.replace(/\D/g, '');
    label.textContent = `${displayName} ${num} →`;

    const select = document.createElement('select');
    select.className = 'pinSelect';

    // Options: all free pins + current assigned pin
    const used = getUsedPins().filter((p) => p !== part.assignedPin);
    const available = DIGITAL_PINS.filter((p) => !used.includes(p));

    // If current assigned pin is somehow invalid/taken (shouldn't happen with correct logic), handle gracefully
    if (part.assignedPin && !available.includes(part.assignedPin) && !used.includes(part.assignedPin)) {
        available.push(part.assignedPin);
    }
    available.sort((a, b) => a - b);

    for (const p of available) {
      const opt = document.createElement('option');
      opt.value = String(p);
      opt.textContent = `D${p}`;
      if (p === part.assignedPin) opt.selected = true;
      select.appendChild(opt);
    }

    select.addEventListener('change', () => {
      const newPin = Number(select.value);
      if (part.assignedPin !== newPin) {
        part.assignedPin = newPin;
        rewirePartToUno(part);
        renderPinConfigPanel(); // Refresh to update other dropdowns
        refreshGeneratedCode();
        showToast(`${displayName} ${num} rewired to D${newPin}.`);
      }
    });

    row.appendChild(label);
    row.appendChild(select);
    list.appendChild(row);
  }
}

/**
 * Rewire a specific component to the UNO based on its `assignedPin`.
 */
function rewirePartToUno(part) {
  if (!part.assignedPin) return;

  const unoPart = state.parts.find((p) => p.kind === 'uno');
  if (!unoPart) return;

  const unoWrap = canvas.querySelector(`.component[data-part-id="${unoPart.id}"]`);
  if (!unoWrap) return;
  const unoEl = unoWrap.querySelector('wokwi-arduino-uno');
  if (!unoEl) return;

  const unoPins = getImportantPins('uno', unoEl);
  const targetUnoPin = unoPins.find((p) => p.name === String(part.assignedPin));
  if (!targetUnoPin) return;

  // Update connections where this part is connected to the UNO
  let wired = false;
  for (const c of state.connections) {
    if (c.a.partId === part.id && c.b.partId === unoPart.id) {
      c.b.pin = targetUnoPin.name;
      wired = true;
    } else if (c.b.partId === part.id && c.a.partId === unoPart.id) {
      c.a.pin = targetUnoPin.name;
      wired = true;
    }
  }

  // If not wired yet (e.g. broken connection), try to auto-wire
  if (!wired) {
      autoWirePart(part);
  } else {
      refreshWiring();
  }
}


// ----- Drag from palette -> drop on canvas -----
for (const item of document.querySelectorAll('.palette__item')) {
  item.addEventListener('dragstart', (e) => {
    e.dataTransfer.setData('text/plain', item.dataset.part);
    e.dataTransfer.effectAllowed = 'copy';
  });
}

canvas.addEventListener('dragover', (e) => {
  e.preventDefault();
  e.dataTransfer.dropEffect = 'copy';
});

canvas.addEventListener('drop', (e) => {
  e.preventDefault();
  const kind = e.dataTransfer.getData('text/plain');
  if (!kind) return;

  const rect = canvas.getBoundingClientRect();
  const x = Math.max(10, e.clientX - rect.left - 60);
  const y = Math.max(10, e.clientY - rect.top - 50);
  addPart(kind, x, y);
});

function addPart(kind, x, y) {
  if (kind === 'uno' && state.parts.some((p) => p.kind === 'uno')) {
    showToast('Only one Arduino Uno is allowed (already on canvas).');
    return;
  }

  const id = `${kind}${state.seq++}`;
  
  // Determine assignedPin
  let assignedPin = undefined;
  if (kind === 'led') {
      assignedPin = getNextAvailablePin(10); // Default 10
  } else if (kind === 'button') {
      assignedPin = getNextAvailablePin(2); // Default 2
  }

  const part = { id, kind, x, y, assignedPin };
  state.parts.push(part);

  const el = renderPart(part);
  canvas.appendChild(el);
  
  // Update UI panel so user sees the new pin assignment
  renderPinConfigPanel();

  // Auto-wire newly added components (LED / Button) to the Arduino Uno
  if (part.kind === 'uno') {
    // If UNO was just added, attempt to auto-wire all existing components
    for (const p of state.parts) {
      if (p.id === part.id) continue;
      autoWirePart(p);
    }
  } else {
    autoWirePart(part);
  }
  refreshWiring();
  refreshGeneratedCode();
}

/**
 * Auto-wire a newly added part to the Arduino Uno according to the
 * current pin configuration (`part.assignedPin`).
 */
function autoWirePart(part) {
  // Only wire LEDs and Buttons
  if (!(part.kind === 'led' || part.kind === 'button')) return;
  
  // If no pin assigned (e.g. no pins left), skip wiring
  if (typeof part.assignedPin !== 'number') {
      showToast(`No free pins for ${part.kind}.`);
      return;
  }

  const unoPart = state.parts.find((p) => p.kind === 'uno');
  if (!unoPart) return; // nothing to wire to yet

  const wrap = canvas.querySelector(`.component[data-part-id="${part.id}"]`);
  const unoWrap = canvas.querySelector(`.component[data-part-id="${unoPart.id}"]`);
  if (!wrap || !unoWrap) return;

  const partEl = wrap.querySelector(part.kind === 'led' ? 'wokwi-led' : 'wokwi-pushbutton');
  const unoEl = unoWrap.querySelector('wokwi-arduino-uno');
  if (!partEl || !unoEl) return;

  const partPins = getImportantPins(part.kind, partEl);
  if (!partPins.length) return;

  // Choose the primary pin on the component (first important pin)
  const compPinName = partPins[0].name;

  // Find the UNO pin name that matches the assigned pin
  const unoPins = getImportantPins('uno', unoEl);
  const unoPin = unoPins.find((p) => p.name === String(part.assignedPin));
  if (!unoPin) return;

  // Avoid duplicate wires for the same endpoints
  const a = { partId: part.id, pin: compPinName };
  const b = { partId: unoPart.id, pin: unoPin.name };
  const exists = state.connections.some(
    (c) =>
      (c.a.partId === a.partId && c.a.pin === a.pin && c.b.partId === b.partId && c.b.pin === b.pin) ||
      (c.b.partId === a.partId && c.b.pin === a.pin && c.a.partId === b.partId && c.a.pin === b.pin),
  );
  if (!exists) {
    state.connections.push({ id: `w${Date.now()}_${Math.random().toString(16).slice(2)}`, a, b });
  }
}

function renderPart(part) {
  const wrap = document.createElement('div');
  wrap.className = 'component';
  wrap.dataset.partId = part.id;
  wrap.style.left = `${part.x}px`;
  wrap.style.top = `${part.y}px`;

  const handle = document.createElement('div');
  handle.className = 'component__handle';

  const name = document.createElement('div');
  name.className = 'component__name';
  name.textContent =
    part.kind === 'uno'
      ? 'Arduino Uno'
      : part.kind === 'led'
        ? 'LED'
        : 'Push Button';

  const del = document.createElement('button');
  del.className = 'component__delete';
  del.type = 'button';
  del.textContent = 'Delete';
  del.addEventListener('click', () => removePart(part.id));

  handle.appendChild(name);
  handle.appendChild(del);

  const body = document.createElement('div');
  body.className = 'component__body';

  let partEl;
  if (part.kind === 'uno') {
    partEl = document.createElement('wokwi-arduino-uno');
    partEl.style.transform = 'scale(0.72)';
    partEl.style.transformOrigin = 'top left';
  } else if (part.kind === 'led') {
    partEl = document.createElement('wokwi-led');
    partEl.setAttribute('color', 'red');
    partEl.setAttribute('label', 'LED');
  } else {
    partEl = document.createElement('wokwi-pushbutton');
    partEl.setAttribute('color', 'red');
    partEl.setAttribute('label', 'BTN');
    partEl.setAttribute('xray', ''); // keep it simple (off)
  }

  partEl.dataset.partKind = part.kind;
  body.appendChild(partEl);

  wrap.appendChild(handle);
  wrap.appendChild(body);

  enableDragMove(wrap, handle);
  // Once the element renders, compute pin positions.
  queueMicrotask(() => refreshWiring());
  return wrap;
}

function removePart(partId) {
  // Stop sim if running and we remove required parts
  if (state.running) stopSimulation();

  // Remove any wires connected to this part
  state.connections = state.connections.filter((c) => c.a.partId !== partId && c.b.partId !== partId);
  if (state.wiring.activePin?.partId === partId) state.wiring.activePin = null;

  state.parts = state.parts.filter((p) => p.id !== partId);
  const el = canvas.querySelector(`.component[data-part-id="${partId}"]`);
  if (el) el.remove();

  renderPinConfigPanel();
  refreshWiring();
  refreshGeneratedCode();
}

function enableDragMove(wrap, handle) {
  let startX = 0;
  let startY = 0;
  let originLeft = 0;
  let originTop = 0;
  let dragging = false;

  const onDown = (e) => {
    dragging = true;
    const pt = getClientPoint(e);
    startX = pt.x;
    startY = pt.y;
    originLeft = wrap.offsetLeft;
    originTop = wrap.offsetTop;
    e.preventDefault();
  };

  const onMove = (e) => {
    if (!dragging) return;
    const pt = getClientPoint(e);
    const dx = pt.x - startX;
    const dy = pt.y - startY;

    const maxLeft = canvas.clientWidth - wrap.offsetWidth - 8;
    const maxTop = canvas.clientHeight - wrap.offsetHeight - 8;

    const nextLeft = clamp(originLeft + dx, 8, Math.max(8, maxLeft));
    const nextTop = clamp(originTop + dy, 8, Math.max(8, maxTop));

    wrap.style.left = `${nextLeft}px`;
    wrap.style.top = `${nextTop}px`;

    // Keep state coords in sync (for potential export)
    const partId = wrap.dataset.partId;
    const p = state.parts.find((pp) => pp.id === partId);
    if (p) {
      p.x = nextLeft;
      p.y = nextTop;
    }
    scheduleWiringRefresh();
  };

  const onUp = () => {
    dragging = false;
  };

  handle.addEventListener('mousedown', onDown);
  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);

  // Touch support
  handle.addEventListener('touchstart', onDown, { passive: false });
  window.addEventListener('touchmove', onMove, { passive: false });
  window.addEventListener('touchend', onUp);
}

function getClientPoint(e) {
  if (e.touches && e.touches[0]) return { x: e.touches[0].clientX, y: e.touches[0].clientY };
  return { x: e.clientX, y: e.clientY };
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

// ----- Wiring UI (pin dots + SVG wires) -----
let wiringRefreshQueued = false;
function scheduleWiringRefresh() {
  if (wiringRefreshQueued) return;
  wiringRefreshQueued = true;
  requestAnimationFrame(() => {
    wiringRefreshQueued = false;
    refreshWiring();
  });
}

canvas.addEventListener('mousemove', (e) => {
  if (!state.wiring.activePin) return;
  const rect = canvas.getBoundingClientRect();
  state.wiring.ghostTo = { x: e.clientX - rect.left, y: e.clientY - rect.top };
  renderWires();
});

canvas.addEventListener('mouseleave', () => {
  if (!state.wiring.activePin) return;
  state.wiring.ghostTo = null;
  renderWires();
});

function refreshWiring() {
  // Remove old pin dots/labels
  for (const el of Array.from(canvas.querySelectorAll('.pinDot, .pinLabel'))) el.remove();
  renderPinDots();
  renderWires();
}

function renderPinDots() {
  for (const wrap of Array.from(canvas.querySelectorAll('.component'))) {
    const partId = wrap.dataset.partId;
    const partKind = state.parts.find((p) => p.id === partId)?.kind;
    if (!partKind) continue;

    const wokwiEl =
      partKind === 'uno'
        ? wrap.querySelector('wokwi-arduino-uno')
        : partKind === 'led'
          ? wrap.querySelector('wokwi-led')
          : wrap.querySelector('wokwi-pushbutton');
    if (!wokwiEl) continue;

    const pins = getImportantPins(partKind, wokwiEl);
    for (const pin of pins) {
      const dot = document.createElement('div');
      dot.className = 'pinDot';
      dot.style.left = `${pin.x}px`;
      dot.style.top = `${pin.y}px`;
      dot.dataset.partId = partId;
      dot.dataset.pin = pin.name;
      if (
        state.wiring.activePin &&
        state.wiring.activePin.partId === partId &&
        state.wiring.activePin.pin === pin.name
      ) {
        dot.classList.add('is-active');
      }

      dot.addEventListener('click', (e) => {
        e.stopPropagation();
        onPinClick({ partId, pin: pin.name });
      });

      const label = document.createElement('div');
      label.className = 'pinLabel';
      if (partKind === 'uno') label.classList.add('pinLabel--visible');
      label.style.left = `${pin.x}px`;
      label.style.top = `${pin.y}px`;
      label.textContent = getPinDisplayName(partKind, pin.name);

      canvas.appendChild(dot);
      canvas.appendChild(label);
    }
  }
}

function onPinClick(endpoint) {
  const active = state.wiring.activePin;
  if (!active) {
    state.wiring.activePin = endpoint;
    state.wiring.ghostTo = null;
    refreshWiring();
    return;
  }

  // clicking the same pin cancels
  if (active.partId === endpoint.partId && active.pin === endpoint.pin) {
    state.wiring.activePin = null;
    state.wiring.ghostTo = null;
    refreshWiring();
    return;
  }

  // prevent multiple wires between same endpoints (either direction)
  const exists = state.connections.some(
    (c) =>
      (c.a.partId === active.partId &&
        c.a.pin === active.pin &&
        c.b.partId === endpoint.partId &&
        c.b.pin === endpoint.pin) ||
      (c.b.partId === active.partId &&
        c.b.pin === active.pin &&
        c.a.partId === endpoint.partId &&
        c.a.pin === endpoint.pin),
  );
  if (!exists) {
    state.connections.push({
      id: `w${Date.now()}_${Math.random().toString(16).slice(2)}`,
      a: active,
      b: endpoint,
    });
  }

  state.wiring.activePin = null;
  state.wiring.ghostTo = null;
  refreshWiring();
  refreshGeneratedCode();
}

function renderWires() {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  wiresSvg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  wiresSvg.setAttribute('width', `${w}`);
  wiresSvg.setAttribute('height', `${h}`);

  // clear
  while (wiresSvg.firstChild) wiresSvg.firstChild.remove();

  const pinPosCache = buildPinPositionCache();

  for (const c of state.connections) {
    const aKey = `${c.a.partId}:${c.a.pin}`;
    const bKey = `${c.b.partId}:${c.b.pin}`;
    const a = pinPosCache.get(aKey);
    const b = pinPosCache.get(bKey);
    if (!a || !b) continue;

    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('class', 'wire');
    path.setAttribute('d', orthogonalPath(a, b));
    path.dataset.wireId = c.id;
    path.style.pointerEvents = 'auto';
    path.addEventListener('click', (e) => {
      e.stopPropagation();
      deleteWire(c.id);
    });
    wiresSvg.appendChild(path);
  }

  // ghost wire when connecting
  if (state.wiring.activePin) {
    const aKey = `${state.wiring.activePin.partId}:${state.wiring.activePin.pin}`;
    const a = pinPosCache.get(aKey);
    const b = state.wiring.ghostTo;
    if (a && b) {
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('class', 'wire wire--ghost');
      path.setAttribute('d', orthogonalPath(a, b));
      wiresSvg.appendChild(path);
    }
  }
}

canvas.addEventListener('click', () => {
  // Clicking empty canvas cancels an in-progress wire
  if (!state.wiring.activePin) return;
  state.wiring.activePin = null;
  state.wiring.ghostTo = null;
  refreshWiring();
});

function deleteWire(wireId) {
  state.connections = state.connections.filter((c) => c.id !== wireId);
  refreshWiring();
  refreshGeneratedCode();
}

function orthogonalPath(a, b) {
  // Simple elbow path: horizontal then vertical
  const midX = (a.x + b.x) / 2;
  return `M ${a.x} ${a.y} L ${midX} ${a.y} L ${midX} ${b.y} L ${b.x} ${b.y}`;
}

function buildPinPositionCache() {
  /** @type {Map<string, {x:number,y:number}>} */
  const map = new Map();
  for (const wrap of Array.from(canvas.querySelectorAll('.component'))) {
    const partId = wrap.dataset.partId;
    const partKind = state.parts.find((p) => p.id === partId)?.kind;
    if (!partKind) continue;

    const wokwiEl =
      partKind === 'uno'
        ? wrap.querySelector('wokwi-arduino-uno')
        : partKind === 'led'
          ? wrap.querySelector('wokwi-led')
          : wrap.querySelector('wokwi-pushbutton');
    if (!wokwiEl) continue;

    const pins = getImportantPins(partKind, wokwiEl);
    for (const pin of pins) map.set(`${partId}:${pin.name}`, { x: pin.x, y: pin.y });
  }
  return map;
}

function getImportantPins(kind, wokwiEl) {
  const pinInfo = wokwiEl.pinInfo || [];
  // Arduino Uno: expose every connectable pin (digital 0–13, analog A0–A5, power, etc.)
  const filtered =
    kind === 'uno'
      ? pinInfo
      : kind === 'led'
        ? pinInfo.filter((p) => p.name === 'A' || p.name === 'C')
        : pinInfo.filter((p) => ['1.l', '2.l', '1.r', '2.r'].includes(p.name));

  return filtered
    .map((p) => ({ name: p.name, ...pinToCanvasXY(wokwiEl, p.x, p.y) }))
    .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
}

/** Short label for pin (e.g. "GND.1" → "GND", "13" → "13") for display beside the dot. */
function getPinDisplayName(kind, pinName) {
  if (kind !== 'uno') return pinName;
  if (pinName.startsWith('GND')) return 'GND';
  if (pinName === 'A4.2') return 'A4';
  if (pinName === 'A5.2') return 'A5';
  return pinName;
}

function pinToCanvasXY(wokwiEl, pinX, pinY) {
  const canvasRect = canvas.getBoundingClientRect();

  // Best effort: use the element's internal <svg> bounding box + viewBox mapping
  const svg = wokwiEl.shadowRoot?.querySelector('svg');
  if (svg && svg.getBoundingClientRect) {
    const svgRect = svg.getBoundingClientRect();
    const vb = svg.viewBox?.baseVal;
    const vbW = vb?.width || 0;
    const vbH = vb?.height || 0;

    // Many Wokwi elements define pin coordinates in the SVG coordinate system,
    // but some SVGs don't set a viewBox. In that case, fall back to width/height.
    let coordW = vbW;
    let coordH = vbH;
    if (!(coordW > 0 && coordH > 0)) {
      const attrW = Number.parseFloat(svg.getAttribute('width') || '');
      const attrH = Number.parseFloat(svg.getAttribute('height') || '');
      if (Number.isFinite(attrW) && attrW > 0) coordW = attrW;
      if (Number.isFinite(attrH) && attrH > 0) coordH = attrH;
    }
    if (!(coordW > 0 && coordH > 0) && svg.getBBox) {
      try {
        const bb = svg.getBBox();
        if (bb.width > 0) coordW = bb.width;
        if (bb.height > 0) coordH = bb.height;
      } catch {
        // ignore
      }
    }

    if (coordW > 0 && coordH > 0) {
      const px = svgRect.left + (pinX / coordW) * svgRect.width;
      const py = svgRect.top + (pinY / coordH) * svgRect.height;
      return { x: px - canvasRect.left, y: py - canvasRect.top };
    }
  }

  // Fallback: position relative to the wokwi element box (less accurate)
  const r = wokwiEl.getBoundingClientRect();
  return { x: r.left - canvasRect.left + pinX, y: r.top - canvasRect.top + pinY };
}

// ----- Auto Code Generation -----
function refreshGeneratedCode() {
  codeText.value = generateArduinoSketch();
}

function has(kind) {
  return state.parts.some((p) => p.kind === kind);
}

function generateArduinoSketch() {
  const uno = state.parts.find((p) => p.kind === 'uno');
  // Sort by ID to ensure stable pairing (Button 1 -> LED 1, etc.)
  const leds = state.parts.filter((p) => p.kind === 'led').sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
  const btns = state.parts.filter((p) => p.kind === 'button').sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));

  if (!uno && leds.length === 0 && btns.length === 0) {
    return `// Auto-generated by Arduino Circuit Builder\n` +
           `// Drag components from the left palette onto the canvas.\n`;
  }

  const lines = [];
  
  // Header comment block with circuit configuration
  lines.push('/*');
  lines.push(' * Auto-generated Arduino Sketch');
  lines.push(' * Generated by Arduino Circuit Builder');
  lines.push(' * ');
  lines.push(' * Circuit Configuration:');
  lines.push(` *   - Arduino Uno: ${uno ? 'Present' : 'NOT on canvas (warning below)'}`);
  lines.push(` *   - Number of LEDs: ${leds.length}`);
  lines.push(` *   - Number of Buttons: ${btns.length}`);
  lines.push(' * ');
  lines.push(' * Pin Configuration (Arduino Uno Digital Pins D2-D13):');
  
  // LED pin assignments
  for (let i = 0; i < leds.length; i++) {
    const led = leds[i];
    if (typeof led.assignedPin === 'number') {
      lines.push(` *   LED ${i + 1} -> Digital Pin D${led.assignedPin}`);
    }
  }
  
  // Button pin assignments
  for (let i = 0; i < btns.length; i++) {
    const btn = btns[i];
    if (typeof btn.assignedPin === 'number') {
      lines.push(` *   Button ${i + 1} -> Digital Pin D${btn.assignedPin}`);
    }
  }
  lines.push(' * ');
  lines.push(' * Logic: Button pressed (GPIO HIGH) -> LED ON (GPIO HIGH)');
  lines.push(' *        Button released (GPIO LOW) -> LED OFF (GPIO LOW)');
  lines.push(' */');
  lines.push('');

  // Include Arduino header
  lines.push('#include <Arduino.h>');
  lines.push('');
  
  // Define pin constants with clear naming
  for (let i = 0; i < leds.length; i++) {
    const led = leds[i];
    if (typeof led.assignedPin === 'number') {
      lines.push(`// LED ${i + 1} connected to Digital Pin D${led.assignedPin}`);
      lines.push(`#define LED_${i + 1}_PIN ${led.assignedPin}`);
    }
  }
  lines.push('');
  
  for (let i = 0; i < btns.length; i++) {
    const btn = btns[i];
    if (typeof btn.assignedPin === 'number') {
      lines.push(`// Button ${i + 1} connected to Digital Pin D${btn.assignedPin}`);
      lines.push(`#define BUTTON_${i + 1}_PIN ${btn.assignedPin}`);
    }
  }
  lines.push('');

  // Setup function with pinMode configuration
  lines.push('void setup() {');
  lines.push('  // Configure LED pins as OUTPUT');
  for (let i = 0; i < leds.length; i++) {
    const led = leds[i];
    if (typeof led.assignedPin === 'number') {
      lines.push(`  pinMode(LED_${i + 1}_PIN, OUTPUT);`);
    }
  }
  lines.push('');
  lines.push('  // Configure button pins as INPUT');
  for (let i = 0; i < btns.length; i++) {
    const btn = btns[i];
    if (typeof btn.assignedPin === 'number') {
      lines.push(`  pinMode(BUTTON_${i + 1}_PIN, INPUT);`);
    }
  }
  lines.push('');
  
  // Initialize LEDs to OFF state
  lines.push('  // Initialize all LEDs to OFF (LOW)');
  for (let i = 0; i < leds.length; i++) {
    const led = leds[i];
    if (typeof led.assignedPin === 'number') {
      lines.push(`  digitalWrite(LED_${i + 1}_PIN, LOW);`);
    }
  }
  lines.push('');
  
  // Optional serial debugging
  lines.push('  // Initialize serial communication for debugging');
  lines.push('  Serial.begin(9600);');
  lines.push('}');
  lines.push('');

  // Loop function with button-LED logic
  lines.push('void loop() {');
  lines.push('  // Main Logic: 1:1 Button-LED Pairing');
  lines.push('  // Button pressed (GPIO HIGH) -> LED ON (GPIO HIGH)');
  lines.push('  // Button released (GPIO LOW) -> LED OFF (GPIO LOW)');
  lines.push('');
  
  // Logic: 1:1 Pairing (Button 1 -> LED 1, Button 2 -> LED 2, etc.)
  const pairsCount = Math.min(leds.length, btns.length);

  if (pairsCount > 0) {
     for (let i = 0; i < pairsCount; i++) {
        const led = leds[i];
        const btn = btns[i];
        if (typeof led.assignedPin === 'number' && typeof btn.assignedPin === 'number') {
           lines.push(`  // Pair ${i + 1}: Button ${i + 1} (D${btn.assignedPin}) controls LED ${i + 1} (D${led.assignedPin})`);
           lines.push(`  // digitalRead() reads button state, digitalWrite() controls LED`);
           lines.push(`  if (digitalRead(BUTTON_${i + 1}_PIN) == HIGH) {`);
           lines.push(`    // Button pressed -> Turn LED ON (GPIO HIGH)`);
           lines.push(`    digitalWrite(LED_${i + 1}_PIN, HIGH);`);
           lines.push(`  } else {`);
           lines.push(`    // Button released -> Turn LED OFF (GPIO LOW)`);
           lines.push(`    digitalWrite(LED_${i + 1}_PIN, LOW);`);
           lines.push(`  }`);
           lines.push('');
        }
     }
  }

  // Handle unpaired LEDs (keep them OFF)
  if (leds.length > pairsCount) {
     lines.push(`  // Unpaired LEDs (no corresponding button) - keep OFF`);
     for (let i = pairsCount; i < leds.length; i++) {
         const led = leds[i];
         if (typeof led.assignedPin === 'number') {
            lines.push(`  digitalWrite(LED_${i + 1}_PIN, LOW);  // LED ${i + 1} remains OFF`);
         }
     }
     lines.push('');
  }

  // Handle case with only buttons (no LEDs)
  if (pairsCount === 0 && leds.length === 0 && btns.length > 0) {
     lines.push('  // Buttons present but no LEDs to drive');
     lines.push('  // Button states can be monitored via Serial Monitor:');
     for (let i = 0; i < btns.length; i++) {
        const btn = btns[i];
        if (typeof btn.assignedPin === 'number') {
           lines.push(`  // Button ${i + 1}: ${btn.assignedPin}`);
        }
     }
     lines.push('');
  }

  // Small delay for stability/debouncing
  lines.push('  // Small delay for button debouncing stability');
  lines.push('  delay(10);');
  lines.push('}');
  lines.push('');

  // Add warning if Arduino Uno is missing
  if (!uno) {
    lines.unshift('// ============================================================================');
    lines.unshift('// WARNING: Arduino Uno is missing from the canvas!');
    lines.unshift('// This code may not work correctly without the Arduino Uno hardware.');
    lines.unshift('// ============================================================================');
    lines.unshift('');
  }

  return lines.join('\n') + '\n';
}

// ----- Simulation -----
btnStart.addEventListener('click', () => startSimulation());
btnStop.addEventListener('click', () => stopSimulation());
btnClear.addEventListener('click', () => clearAll());

function getPartElement(partId) {
  const wrap = canvas.querySelector(`.component[data-part-id="${partId}"]`);
  if (!wrap) return null;
  // Return the inner wokwi element
  return wrap.querySelector('wokwi-arduino-uno, wokwi-led, wokwi-pushbutton');
}

function startSimulation() {
  if (state.running) return;

  const unoPart = state.parts.find((p) => p.kind === 'uno');
  if (!unoPart) {
    showToast('Add an Arduino Uno to start.');
    return;
  }
  const unoEl = getPartElement(unoPart.id);
  if (unoEl) unoEl.ledPower = true;

  state.running = true;
  btnStart.disabled = true;
  btnStop.disabled = false;

  // Sort components by ID for stable pairing
  const leds = state.parts
    .filter((p) => p.kind === 'led')
    .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }))
    .map(p => ({ ...p, el: getPartElement(p.id) }));

  const btns = state.parts
    .filter((p) => p.kind === 'button')
    .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }))
    .map(p => ({ ...p, el: getPartElement(p.id) }));

  // Logic: 1:1 Pairing (Button 1 -> LED 1, Button 2 -> LED 2, etc.)
  const handlers = [];
  const pairsCount = Math.min(leds.length, btns.length);

  for (let i = 0; i < pairsCount; i++) {
      const led = leds[i];
      const btn = btns[i];

      if (btn.el && led.el) {
          const onPress = () => {
              if (state.running) {
                  led.el.value = true;
                  led.el.brightness = 1.0;
                  if (led.assignedPin === 13 && unoEl) unoEl.led13 = true;
              }
          };

          const onRelease = () => {
              if (state.running) {
                  led.el.value = false;
                  if (led.assignedPin === 13 && unoEl) unoEl.led13 = false;
              }
          };

          btn.el.addEventListener('button-press', onPress);
          btn.el.addEventListener('button-release', onRelease);
          handlers.push({ btnEl: btn.el, onPress, onRelease });
      }
  }

  if (pairsCount > 0) {
      const unpaired = leds.length - pairsCount;
      const msg = unpaired > 0 
          ? `Simulating ${pairsCount} pair(s). ${unpaired} LED(s) have no button.`
          : `Simulating ${pairsCount} Button-LED pair(s).`;
      showToast(msg);
  } else {
      if (leds.length === 0 && btns.length === 0) {
          showToast('Simulation running (nothing to actuate).');
      } else if (leds.length > 0) {
          showToast('Simulation running: LEDs OFF (no button pairs).');
      }
  }

  state._sim = { type: 'pairs', handlers, unoEl };
}

function stopSimulation() {
  if (!state.running) return;
  state.running = false;
  btnStart.disabled = false;
  btnStop.disabled = true;

  if (state._sim) {
      if (state._sim.handlers) {
          for (const h of state._sim.handlers) {
              h.btnEl.removeEventListener('button-press', h.onPress);
              h.btnEl.removeEventListener('button-release', h.onRelease);
          }
      }
      
      if (typeof state._sim.interval === 'number') {
          window.clearInterval(state._sim.interval);
      }
      
      // Reset Uno LEDs
      if (state._sim.unoEl) {
          state._sim.unoEl.ledPower = false;
          state._sim.unoEl.led13 = false;
      }
  }
  
  // Turn off all LEDs
  state.parts.filter(p => p.kind === 'led').forEach(p => {
      const el = getPartElement(p.id);
      if (el) el.value = false;
  });

  state._sim = null;
  showToast('Simulation stopped.');
}

function clearAll() {
  if (state.running) stopSimulation();
  state.parts = [];
  state.seq = 1;
  state.connections = [];
  state.wiring.activePin = null;
  state.wiring.ghostTo = null;
  
  // Clear DOM elements
  const components = document.querySelectorAll('.component');
  components.forEach(el => el.remove());
  
  renderPinConfigPanel();
  refreshWiring();
  refreshGeneratedCode();
  showToast('Canvas cleared.');
}

// Initial init
renderPinConfigPanel();
refreshGeneratedCode();
refreshWiring();

// Show code panel by default to display auto-generated Arduino code
setView('code');
