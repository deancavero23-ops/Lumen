/* Mi Agenda - lógica principal */
(() => {
  'use strict';

  // -------------------- Estado y utilidades --------------------
  const DEMO_MODE = new URLSearchParams(location.search).has('demo');
  const STORAGE_KEY = DEMO_MODE ? 'miagenda_demo_v1' : 'miagenda_v1';
  const DEFAULT_SETTINGS = {
    palette: 'oceano',
    customColors: { primary: '#2f6f6a', bg: '#f6f4f0', paper: '#fffdf9', text: '#24303f' },
    paper: 'liso',
    font: 'moderna',
    voiceReplies: true,
    autoListen: false,
    voiceRate: 0.95,
    customToneName: '',
    customToneData: '',
    defaultTone: 'suave',
    autoReadPendingOnOpen: true,
    autoSeasonTheme: false,
    seasonPreview: '',
    notebookImage: ''
  };

  const PALETTES = [
    { id: 'oceano', name: 'Océano', desc: 'Sereno y elegante', colors: { primary: '#2f6f6a', bg: '#f6f4f0', paper: '#fffdf9', text: '#24303f' } },
    { id: 'vino', name: 'Vino', desc: 'Cálido y distinguido', colors: { primary: '#7a4a58', bg: '#f8f4f2', paper: '#fffaf8', text: '#2f2a2c' } },
    { id: 'oliva', name: 'Oliva', desc: 'Natural y suave', colors: { primary: '#6a7a52', bg: '#f6f6f1', paper: '#fcfcf8', text: '#2f352b' } },
    { id: 'lavanda', name: 'Lavanda', desc: 'Delicado y moderno', colors: { primary: '#6f6a93', bg: '#f6f5f8', paper: '#fdfcff', text: '#2f2d3a' } },
    { id: 'arena', name: 'Arena', desc: 'Limpio y luminoso', colors: { primary: '#a07a58', bg: '#f8f5f1', paper: '#fffdf9', text: '#3a332d' } },
    { id: 'noche', name: 'Noche suave', desc: 'Sobrio y profundo', colors: { primary: '#5b7fa6', bg: '#f2f4f7', paper: '#fbfcfe', text: '#233041' } },
    { id: 'navidad', name: '🎄 Navidad', desc: 'Rojo, verde y nieve', colors: { primary: '#a83232', bg: '#f5f1ea', paper: '#fffaf4', text: '#2d2a25' } },
    { id: 'primavera', name: '🌸 Primavera', desc: 'Verde fresco y claro', colors: { primary: '#5f9368', bg: '#f2f7f0', paper: '#fdfff9', text: '#28352a' } },
    { id: 'verano', name: '☀️ Verano', desc: 'Cálido y luminoso', colors: { primary: '#c98224', bg: '#fff8eb', paper: '#fffdf5', text: '#3a3022' } },
    { id: 'otono', name: '🍂 Otoño', desc: 'Terracota y hojas', colors: { primary: '#9d5733', bg: '#f8f2e9', paper: '#fffaf2', text: '#33291f' } }
  ];

  const SEASONS = [
    { id: 'invierno', name: 'Invierno', months: [1, 2], palette: 'noche', icon: '❄️' },
    { id: 'primavera', name: 'Primavera', months: [3, 4, 5], palette: 'primavera', icon: '🌸' },
    { id: 'verano', name: 'Verano', months: [6, 7, 8], palette: 'verano', icon: '☀️' },
    { id: 'otono', name: 'Otoño', months: [9, 10, 11], palette: 'otono', icon: '🍂' },
    { id: 'navidad', name: 'Navidad', months: [12], palette: 'navidad', icon: '🎄' }
  ];

  let state = null;
  let currentFilter = 'todos';
  let activeAlarmId = null;
  let recognition = null;
  let isListening = false;
  let listenMode = 'command'; // command | dictation
  let dictationTarget = null;
  let voiceRestartWanted = false;
  let manualStop = false;
  let lastTriggeredMinute = {}; // id -> "YYYY-MM-DDTHH:MM"
  let audioCtx = null;
  let customAudio = null;
  let pendingAnnounceTimer = null;
  let pendingAnnounceDone = false;
  let sheetImageTargetId = null;
  let notebookPage = 0;

  // Memoria segura: en algunos móviles localStorage falla al abrir archivos file://
  const memoryStore = {};
  const storage = {
    getItem(key) {
      try { return localStorage.getItem(key); }
      catch (e) { return Object.prototype.hasOwnProperty.call(memoryStore, key) ? memoryStore[key] : null; }
    },
    setItem(key, value) {
      memoryStore[key] = String(value);
      try { localStorage.setItem(key, value); } catch (e) {}
    },
    removeItem(key) {
      delete memoryStore[key];
      try { localStorage.removeItem(key); } catch (e) {}
    }
  };

  state = loadState();
  if (DEMO_MODE) {
    state = { reminders: seedDemo(), settings: { ...DEFAULT_SETTINGS, voiceReplies: true, autoReadPendingOnOpen: true } };
  }

  function uid() {
    return 'r_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  }

  function todayISO() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const da = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${da}`;
  }

  function nowHM() {
    const d = new Date();
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  function loadState() {
    try {
      const raw = storage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          reminders: Array.isArray(parsed.reminders) ? parsed.reminders : [],
          settings: { ...DEFAULT_SETTINGS, ...(parsed.settings || {}), customColors: { ...DEFAULT_SETTINGS.customColors, ...((parsed.settings && parsed.settings.customColors) || {}) } }
        };
      }
    } catch (e) {
      console.warn('No se pudo leer la memoria, se usará una nueva.', e);
    }
    const seeded = seedDemo();
    const fresh = { reminders: seeded, settings: { ...DEFAULT_SETTINGS } };
    storage.setItem(STORAGE_KEY, JSON.stringify(fresh));
    return fresh;
  }

  function saveState(msg) {
    storage.setItem(STORAGE_KEY, JSON.stringify(state));
    updateMemoryNote();
    if (msg) showToast(msg, 'success');
  }

  function seedDemo() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    const base = `${y}-${m}-${day}`;
    const tomorrow = new Date(d.getTime() + 86400000);
    const t2 = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth()+1).padStart(2,'0')}-${String(tomorrow.getDate()).padStart(2,'0')}`;
    const later = new Date(d.getTime() + 10 * 60000);
    const laterHM = `${String(later.getHours()).padStart(2,'0')}:${String(later.getMinutes()).padStart(2,'0')}`;
    return [
      { id: uid(), title: 'Tomar agua', note: 'Bebe un vaso de agua para mantenerte hidratado.', date: base, time: laterHM, tone: 'suave', priority: 'normal', voice: true, done: false, createdAt: Date.now() },
      { id: uid(), title: 'Llamar a mamá', note: 'Llamar para saludar y saber cómo está.', date: base, time: '18:00', tone: 'campana', priority: 'alta', voice: true, done: false, createdAt: Date.now() },
      { id: uid(), title: 'Revisar pendientes del día', note: 'Repasar la lista y organizar lo importante.', date: t2, time: '09:00', tone: 'melodia', priority: 'normal', voice: true, done: false, createdAt: Date.now() }
    ];
  }

  function esc(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fmtDateLong(iso) {
    if (!iso) return '';
    const [y,m,d] = iso.split('-').map(Number);
    const dt = new Date(y, m-1, d);
    return dt.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  }

  function fmtDateShort(iso) {
    if (!iso) return '';
    const [y,m,d] = iso.split('-').map(Number);
    const dt = new Date(y, m-1, d);
    return dt.toLocaleDateString('es-ES', { day: 'numeric', month: 'short' });
  }

  function fmtTime(hm) {
    if (!hm) return '';
    const [h,m] = hm.split(':').map(Number);
    const dt = new Date();
    dt.setHours(h, m, 0, 0);
    return dt.toLocaleTimeString('es-ES', { hour: 'numeric', minute: '2-digit' });
  }

  function isToday(iso) { return iso === todayISO(); }
  function isPast(iso, hm) {
    if (!iso || !hm) return false;
    return new Date(`${iso}T${hm}:00`) < new Date();
  }

  function relativeDay(iso) {
    const t = todayISO();
    if (iso === t) return 'Hoy';
    const tom = new Date(); tom.setDate(tom.getDate()+1);
    const t2 = `${tom.getFullYear()}-${String(tom.getMonth()+1).padStart(2,'0')}-${String(tom.getDate()).padStart(2,'0')}`;
    if (iso === t2) return 'Mañana';
    return fmtDateShort(iso);
  }
  // -------------------- UI / navegación --------------------
  function showView(view, opts) {
    document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + view));
    document.querySelectorAll('.nav-btn[data-view]').forEach(b => b.classList.toggle('active', b.dataset.view === view));
    document.querySelectorAll('.mobile-nav-btn[data-view]').forEach(b => b.classList.toggle('active', b.dataset.view === view));
    if (view !== 'nuevo' && !opts?.keepForm) resetForm();
    if (view === 'recordatorios') renderReminders();
    if (view === 'cuaderno') renderCuaderno();
    if (view === 'inicio') renderHome();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  window.showView = showView;

  function setFilter(filter, btn) {
    currentFilter = filter;
    document.querySelectorAll('.chip[data-filter]').forEach(c => c.classList.toggle('active', c.dataset.filter === filter));
    renderReminders();
  }
  window.setFilter = setFilter;

  function showToast(message, type) {
    const wrap = document.getElementById('toastWrap');
    const el = document.createElement('div');
    el.className = 'toast ' + (type || '');
    el.textContent = message;
    wrap.appendChild(el);
    setTimeout(() => el.remove(), 3400);
  }

  function updateClock() {
    const d = new Date();
    const time = d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
    const date = d.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });
    document.getElementById('clockTime').textContent = time;
    document.getElementById('clockDate').textContent = date.charAt(0).toUpperCase() + date.slice(1);

    const hour = d.getHours();
    let g = 'Buen día';
    if (hour >= 12 && hour < 19) g = 'Buenas tardes';
    else if (hour >= 19 || hour < 5) g = 'Buenas noches';
    document.getElementById('greeting').textContent = g;
    document.getElementById('topbarDate').textContent = d.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' }).replace(/^./, c => c.toUpperCase());
  }

  function getNextPending() {
    const now = new Date();
    return state.reminders
      .filter(r => !r.done && r.date && r.time && new Date(`${r.date}T${r.time}:00`) >= new Date(now.getTime() - 60000))
      .sort((a,b) => (`${a.date}T${a.time}`).localeCompare(`${b.date}T${b.time}`))[0] || null;
  }

  function updateNextReminderLabel() {
    const next = getNextPending();
    const el = document.getElementById('nextReminderLabel');
    if (!next) { el.textContent = 'Sin recordatorios pendientes'; return; }
    el.textContent = `${next.title} · ${relativeDay(next.date)} ${fmtTime(next.time)}`;
  }
  // -------------------- Render --------------------
  function renderHome() {
    const pending = state.reminders.filter(r => !r.done);
    const today = pending.filter(r => isToday(r.date));
    const done = state.reminders.filter(r => r.done);
    document.getElementById('statToday').textContent = today.length;
    document.getElementById('statPending').textContent = pending.length;
    document.getElementById('statDone').textContent = done.length;
    updateNextReminderLabel();

    const upcoming = pending
      .slice()
      .sort((a,b) => (`${a.date}T${a.time}`).localeCompare(`${b.date}T${b.time}`))
      .slice(0, 4);

    const list = document.getElementById('upcomingList');
    if (!upcoming.length) {
      list.innerHTML = emptyState('Sin recordatorios por ahora', 'Cuando crees uno, aparecerá aquí. Puedes usar el botón + o dictarlo con tu voz.');
      return;
    }
    list.innerHTML = upcoming.map(reminderCard).join('');
  }

  function renderReminders() {
    const q = (document.getElementById('searchInput').value || '').trim().toLowerCase();
    let items = state.reminders.slice();
    if (currentFilter === 'pendientes') items = items.filter(r => !r.done);
    if (currentFilter === 'hoy') items = items.filter(r => isToday(r.date) && !r.done);
    if (currentFilter === 'completados') items = items.filter(r => r.done);
    if (q) {
      items = items.filter(r => (`${r.title} ${r.note || ''}`).toLowerCase().includes(q));
    }
    items.sort((a,b) => {
      if (a.done !== b.done) return a.done ? 1 : -1;
      return (`${a.date}T${a.time}`).localeCompare(`${b.date}T${b.time}`);
    });

    const list = document.getElementById('allRemindersList');
    if (!items.length) {
      list.innerHTML = emptyState('No hay recordatorios aquí', q ? 'Prueba con otra búsqueda o cambia el filtro.' : 'Crea tu primer recordatorio con el botón “Nuevo”.');
      return;
    }
    list.innerHTML = items.map(reminderCard).join('');
  }

  function renderCuaderno() {
    const host = document.getElementById('notebookSheets');
    if (!host) return;
    const items = state.reminders.slice().sort((a,b) => {
      if (a.done !== b.done) return a.done ? 1 : -1;
      return (`${a.date}T${a.time}`).localeCompare(`${b.date}T${b.time}`);
    });
    const indicator = document.getElementById('notebookPage');
    if (!items.length) {
      host.innerHTML = '<div class="notebook-empty">Tu cuaderno está vacío. Crea una hoja nueva o usa el botón de voz.</div>';
      if (indicator) indicator.textContent = '0 / 0';
      return;
    }
    host.innerHTML = items.map(r => {
      const label = r.done ? 'Hecho' : `${esc(relativeDay(r.date))} · ${esc(fmtTime(r.time))}`;
      const note = r.note ? `<p class="sheet-note">${esc(r.note)}</p>` : '';
      const doneBtn = r.done ? '' : `<button class="btn btn-primary btn-sm" onclick="toggleDone('${r.id}')">✓ Hecho</button>`;
      const image = r.image || state.settings.notebookImage || '';
      const imageStyle = image
        ? ` style="background-image:linear-gradient(rgba(255,253,249,.32),rgba(255,253,249,.52)),url('${image}');background-size:cover,auto;background-repeat:no-repeat,repeat;background-position:center,center"`
        : '';
      return `<article class="sheet ${r.done ? 'done' : ''}"${imageStyle}>
        <div class="sheet-holes"><i></i><i></i><i></i></div>
        <button class="sheet-img-btn" onclick="pickSheetImage('${r.id}')" title="Poner imagen a esta hoja" aria-label="Cambiar imagen de la hoja">🖼️</button>
        <div class="sheet-top">
          <span class="sheet-tag">${label}</span>
          <span class="sheet-line"></span>
        </div>
        <h4 class="sheet-title">${esc(r.title)}</h4>
        ${note}
        <div class="sheet-actions">
          <button class="btn btn-secondary btn-sm" onclick="editReminder('${r.id}')">Abrir hoja</button>
          ${doneBtn}
        </div>
      </article>`;
    }).join('');

    notebookPage = Math.max(0, Math.min(notebookPage, items.length - 1));
    if (indicator) indicator.textContent = `${notebookPage + 1} / ${items.length}`;
    if (!host.dataset.scrollBound) {
      host.dataset.scrollBound = '1';
      host.addEventListener('scroll', () => {
        const total = host.querySelectorAll('.sheet').length || 1;
        const w = host.clientWidth || 1;
        const page = Math.max(0, Math.min(total - 1, Math.round(host.scrollLeft / w)));
        notebookPage = page;
        const ind = document.getElementById('notebookPage');
        if (ind) ind.textContent = `${page + 1} / ${total}`;
      }, { passive: true });
    }
  }

  function moveNotebookPage(direction) {
    const host = document.getElementById('notebookSheets');
    if (!host) return;
    const w = host.clientWidth || host.getBoundingClientRect().width || 1;
    try { host.scrollBy({ left: direction * w, behavior: 'smooth' }); }
    catch (e) { host.scrollLeft += direction * w; }
  }
  window.nextNotebookPage = function() { moveNotebookPage(1); };
  window.prevNotebookPage = function() { moveNotebookPage(-1); };

  function emptyState(title, text) {
    return `<div class="empty-state">
      <div class="empty-icon">🗓</div>
      <p class="empty-title">${esc(title)}</p>
      <p class="empty-text">${esc(text)}</p>
    </div>`;
  }

  function reminderCard(r) {
    const note = r.note ? `<p class="reminder-note">${esc(r.note)}</p>` : '';
    const prio = r.priority && r.priority !== 'normal'
      ? `<span class="meta-pill priority-${esc(r.priority)}">${r.priority === 'alta' ? 'Prioridad alta' : 'Prioridad baja'}</span>`
      : '';
    const voice = r.voice ? `<span class="meta-pill">🔊 Voz</span>` : `<span class="meta-pill">🔕 Sin voz</span>`;
    const tone = `<span class="meta-pill">♪ ${esc(toneLabel(r.tone))}</span>`;
    const dateLabel = relativeDay(r.date);
    const timeLabel = fmtTime(r.time);
    return `<article class="reminder-card ${r.done ? 'done' : ''}">
      <div class="reminder-check">
        <button class="check-btn ${r.done ? 'checked' : ''}" onclick="toggleDone('${r.id}')" aria-label="${r.done ? 'Marcar como pendiente' : 'Marcar como completado'}">${r.done ? '✓' : ''}</button>
      </div>
      <div class="reminder-body">
        <p class="reminder-title">${esc(r.title)}</p>
        ${note}
        <div class="reminder-meta">
          <span class="meta-pill">📅 ${esc(dateLabel)}</span>
          <span class="meta-pill">🕒 ${esc(timeLabel)}</span>
          ${tone}
          ${voice}
          ${prio}
        </div>
      </div>
      <div class="reminder-actions">
        <button class="action-btn" onclick="speakReminderById('${r.id}')" aria-label="Escuchar" title="Escuchar">🔊</button>
        <button class="action-btn" onclick="editReminder('${r.id}')" aria-label="Editar" title="Editar">✎</button>
        <button class="action-btn delete" onclick="deleteReminder('${r.id}')" aria-label="Eliminar" title="Eliminar">🗑</button>
      </div>
    </article>`;
  }

  function toneLabel(v) {
    const base = ({ suave:'Suave', campana:'Campana', digital:'Digital', melodia:'Melodía', brillo:'Brillo', archivo:'Mi música / tono' })[v];
    if (base) return base === 'Mi música / tono' && state.settings.customToneName ? `Mi tono: ${state.settings.customToneName}` : base;
    return 'Suave';
  }

  // -------------------- CRUD --------------------
  window.saveReminder = function(e) {
    e.preventDefault();
    const id = document.getElementById('reminderId').value.trim();
    const title = document.getElementById('reminderTitle').value.trim();
    const note = document.getElementById('reminderNote').value.trim();
    const date = document.getElementById('reminderDate').value;
    const time = document.getElementById('reminderTime').value;
    const tone = document.getElementById('reminderTone').value;
    const priority = document.getElementById('reminderPriority').value;
    const voice = document.getElementById('reminderVoice').checked;
    const image = document.getElementById('reminderImage').value;
    state.settings.defaultTone = tone;

    if (!title || !date || !time) {
      showToast('Completa el título, la fecha y la hora.', 'warn');
      return;
    }

    if (id) {
      const r = state.reminders.find(x => x.id === id);
      if (r) {
        Object.assign(r, { title, note, date, time, tone, priority, voice, image, notifiedAt: null });
        saveState('Recordatorio actualizado.');
      }
    } else {
      state.reminders.push({ id: uid(), title, note, date, time, tone, priority, voice, image, done: false, createdAt: Date.now(), notifiedAt: null });
      saveState('Recordatorio guardado.');
    }
    resetForm();
    renderHome();
    renderReminders();
    showView('recordatorios');
    speakIfEnabled('Recordatorio guardado.');
  };

  window.editReminder = function(id) {
    const r = state.reminders.find(x => x.id === id);
    if (!r) return;
    document.getElementById('reminderId').value = r.id;
    document.getElementById('reminderTitle').value = r.title || '';
    document.getElementById('reminderNote').value = r.note || '';
    document.getElementById('reminderDate').value = r.date || '';
    document.getElementById('reminderTime').value = r.time || '';
    document.getElementById('reminderTone').value = r.tone || 'suave';
    document.getElementById('reminderPriority').value = r.priority || 'normal';
    document.getElementById('reminderVoice').checked = !!r.voice;
    document.getElementById('reminderImage').value = r.image || '';
    const imagePreview = document.getElementById('reminderImagePreview');
    if (imagePreview) {
      imagePreview.src = r.image || '';
      imagePreview.style.display = r.image ? 'block' : 'none';
    }
    syncToneUI();
    document.getElementById('formEyebrow').textContent = 'Editar';
    document.getElementById('formTitle').textContent = 'Editar recordatorio';
    document.getElementById('saveBtn').textContent = 'Guardar cambios';
    showView('nuevo', { keepForm: true });
  };

  window.cancelEdit = function() {
    resetForm();
    showView('inicio');
  };

  function resetForm() {
    const form = document.getElementById('reminderForm');
    if (form) form.reset();
    document.getElementById('reminderId').value = '';
    document.getElementById('reminderDate').value = todayISO();
    document.getElementById('reminderTime').value = defaultTime();
    document.getElementById('reminderTone').value = state.settings.defaultTone || 'suave';
    syncToneUI();
    document.getElementById('reminderPriority').value = 'normal';
    document.getElementById('reminderVoice').checked = true;
    const imageInput = document.getElementById('reminderImage');
    if (imageInput) imageInput.value = '';
    const imagePreview = document.getElementById('reminderImagePreview');
    if (imagePreview) { imagePreview.src = ''; imagePreview.style.display = 'none'; }
    document.getElementById('formEyebrow').textContent = 'Nuevo';
    document.getElementById('formTitle').textContent = 'Crear recordatorio';
    document.getElementById('saveBtn').textContent = 'Guardar recordatorio';
  }

  function defaultTime() {
    const d = new Date(Date.now() + 30 * 60000);
    return `${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`;
  }

  window.toggleDone = function(id) {
    const r = state.reminders.find(x => x.id === id);
    if (!r) return;
    r.done = !r.done;
    saveState();
    renderHome();
    renderReminders();
    renderCuaderno();
    showToast(r.done ? 'Recordatorio completado.' : 'Recordatorio marcado como pendiente.', 'success');
  };

  window.deleteReminder = function(id) {
    const r = state.reminders.find(x => x.id === id);
    if (!r) return;
    if (!confirm(`¿Eliminar "${r.title}"?`)) return;
    state.reminders = state.reminders.filter(x => x.id !== id);
    saveState('Recordatorio eliminado.');
    renderHome();
    renderReminders();
    renderCuaderno();
  };
  // -------------------- Ajustes --------------------
  function applySettings() {
    applyPalette(state.settings.palette, false);
    applyAutoSeason();
    applyCustomColorsToInputs();
    setPaper(state.settings.paper, null, false);
    setFont(state.settings.font, false);
    document.getElementById('settingVoiceReplies').checked = !!state.settings.voiceReplies;
    document.getElementById('settingAutoListen').checked = !!state.settings.autoListen;
    const autoReadEl = document.getElementById('settingAutoReadPending'); if (autoReadEl) autoReadEl.checked = state.settings.autoReadPendingOnOpen !== false;
    document.getElementById('settingVoiceRate').value = state.settings.voiceRate || 0.95;
    document.getElementById('rateValue').textContent = String(state.settings.voiceRate || 0.95);
    const autoSeason = document.getElementById('settingAutoSeason'); if (autoSeason) autoSeason.checked = !!state.settings.autoSeasonTheme;
    const seasonMonth = document.getElementById('settingSeasonMonth'); if (seasonMonth) seasonMonth.value = String(state.settings.seasonPreview || (new Date().getMonth() + 1));
    updateNotebookImagePreview();
    renderPalettes();
    syncPaperButtons();
    syncFontInputs();
    updateMemoryNote();
    updateNotifStatus();
  }

  function applyPalette(paletteId, persist) {
    const p = PALETTES.find(x => x.id === paletteId) || PALETTES[0];
    state.settings.palette = p.id;
    state.settings.customColors = { ...p.colors };
    applyColors(p.colors);
    applyCustomColorsToInputs();
    renderPalettes();
    if (persist) saveState();
  }

  function applyColors(c) {
    const root = document.documentElement;
    root.style.setProperty('--primary', c.primary);
    root.style.setProperty('--bg', c.bg);
    root.style.setProperty('--paper', c.paper);
    root.style.setProperty('--text', c.text);
    root.style.setProperty('--primary-soft', mix(c.primary, '#ffffff', 0.86));
    root.style.setProperty('--primary-dark', mix(c.primary, '#000000', 0.22));
    root.style.setProperty('--line', mix(c.text, c.bg, 0.14));
    root.style.setProperty('--muted', mix(c.text, c.bg, 0.48));
    document.querySelector('meta[name="theme-color"]').setAttribute('content', c.primary);
  }

  function mix(hex, other, amount) {
    const a = hexToRgb(hex); const b = hexToRgb(other);
    if (!a || !b) return hex;
    const r = Math.round(a.r + (b.r - a.r) * amount);
    const g = Math.round(a.g + (b.g - a.g) * amount);
    const bl = Math.round(a.b + (b.b - a.b) * amount);
    return rgbToHex(r,g,bl);
  }
  function hexToRgb(hex) {
    const h = (hex || '').replace('#','').trim();
    if (h.length === 3) return { r: parseInt(h[0]+h[0],16), g: parseInt(h[1]+h[1],16), b: parseInt(h[2]+h[2],16) };
    if (h.length !== 6) return null;
    return { r: parseInt(h.slice(0,2),16), g: parseInt(h.slice(2,4),16), b: parseInt(h.slice(4,6),16) };
  }
  function rgbToHex(r,g,b) {
    return '#' + [r,g,b].map(v => Math.max(0,Math.min(255,v)).toString(16).padStart(2,'0')).join('');
  }

  // -------------------- Imágenes del cuaderno --------------------
  function compressImageFile(file, maxWidth, quality) {
    return new Promise((resolve, reject) => {
      if (!file || !file.type || file.type.indexOf('image/') !== 0) { reject(new Error('No es imagen')); return; }
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('No se pudo leer'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('Imagen no válida'));
        img.onload = () => {
          const scale = Math.min(1, maxWidth / (img.width || maxWidth));
          const w = Math.max(1, Math.round(img.width * scale));
          const h = Math.max(1, Math.round(img.height * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w; canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, w, h);
          try { resolve(canvas.toDataURL('image/jpeg', quality || 0.76)); }
          catch (e) { reject(e); }
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  window.loadReminderImage = async function(input) {
    const file = input.files && input.files[0];
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) { showToast('Imagen muy grande. Usa una menor a 8 MB.', 'warn'); input.value = ''; return; }
    try {
      const data = await compressImageFile(file, 1100, 0.76);
      document.getElementById('reminderImage').value = data;
      const prev = document.getElementById('reminderImagePreview');
      prev.src = data; prev.style.display = 'block';
      showToast('Imagen lista para guardar.', 'success');
    } catch (e) { showToast('No se pudo cargar la imagen.', 'warn'); }
    input.value = '';
  };

  window.clearReminderImage = function() {
    document.getElementById('reminderImage').value = '';
    const prev = document.getElementById('reminderImagePreview');
    if (prev) { prev.src = ''; prev.style.display = 'none'; }
  };

  window.pickSheetImage = function(id) {
    sheetImageTargetId = id;
    document.getElementById('sheetImageFile').click();
  };

  window.applySheetImage = async function(input) {
    const file = input.files && input.files[0];
    if (!file || !sheetImageTargetId) return;
    try {
      const data = await compressImageFile(file, 900, 0.72);
      const r = state.reminders.find(x => x.id === sheetImageTargetId);
      if (r) {
        r.image = data;
        saveState('Imagen de hoja guardada.');
        renderCuaderno();
        showToast('Imagen aplicada a la hoja.', 'success');
      }
    } catch (e) { showToast('No se pudo aplicar la imagen.', 'warn'); }
    sheetImageTargetId = null;
    input.value = '';
  };

  function updateNotebookImagePreview() {
    const prev = document.getElementById('notebookImagePreview');
    if (!prev) return;
    if (state.settings.notebookImage) {
      prev.src = state.settings.notebookImage;
      prev.style.display = 'block';
    } else {
      prev.src = '';
      prev.style.display = 'none';
    }
  }

  window.loadNotebookImage = async function(input) {
    const file = input.files && input.files[0];
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) { showToast('Imagen muy grande. Usa una menor a 8 MB.', 'warn'); input.value = ''; return; }
    try {
      const data = await compressImageFile(file, 1100, 0.76);
      state.settings.notebookImage = data;
      saveState('Imagen del cuaderno guardada.');
      updateNotebookImagePreview();
      renderCuaderno();
      showToast('Imagen del cuaderno aplicada.', 'success');
    } catch (e) { showToast('No se pudo cargar la imagen.', 'warn'); }
    input.value = '';
  };

  window.clearNotebookImage = function() {
    state.settings.notebookImage = '';
    saveState('Imagen del cuaderno quitada.');
    updateNotebookImagePreview();
    renderCuaderno();
  };

  function seasonForMonth(month) {
    const m = Number(month);
    return SEASONS.find(s => s.months.indexOf(m) !== -1) || SEASONS[0];
  }

  function applyAutoSeason() {
    if (!state.settings.autoSeasonTheme) return;
    const month = state.settings.seasonPreview
      ? Number(state.settings.seasonPreview)
      : (new Date().getMonth() + 1);
    const season = seasonForMonth(month);
    applyPalette(season.palette, false);
  }

  window.previewSeason = function() {
    const month = parseInt(document.getElementById('settingSeasonMonth').value, 10);
    const season = seasonForMonth(month);
    state.settings.seasonPreview = String(month);
    applyPalette(season.palette, true);
    showToast(`Tema ${season.icon} ${season.name} aplicado.`, 'success');
  };

  function renderPalettes() {
    const html = PALETTES.map(p => {
      const active = state.settings.palette === p.id ? 'active' : '';
      const sw = [p.colors.primary, p.colors.bg, p.colors.paper, p.colors.text]
        .map(c => `<span style="background:${c}"></span>`).join('');
      return `<button type="button" class="palette-card ${active}" onclick="selectPalette('${p.id}')">
        <div class="palette-swatches">${sw}</div>
        <div><span class="palette-name">${p.name}</span><span class="palette-desc">${p.desc}</span></div>
      </button>`;
    }).join('');
    document.querySelectorAll('#paletteGrid, #cuadernoPaletteGrid').forEach(grid => { grid.innerHTML = html; });
  }

  window.selectPalette = function(id) {
    applyPalette(id, true);
    showToast('Paleta aplicada.', 'success');
  };

  function applyCustomColorsToInputs() {
    const c = state.settings.customColors || DEFAULT_SETTINGS.customColors;
    document.getElementById('customPrimary').value = c.primary;
    document.getElementById('customBg').value = c.bg;
    document.getElementById('customPaper').value = c.paper;
    document.getElementById('customText').value = c.text;
  }

  window.applyCustomColors = function() {
    const c = {
      primary: document.getElementById('customPrimary').value,
      bg: document.getElementById('customBg').value,
      paper: document.getElementById('customPaper').value,
      text: document.getElementById('customText').value
    };
    state.settings.customColors = c;
    state.settings.palette = 'personalizado';
    applyColors(c);
    renderPalettes();
    saveState('Colores personalizados guardados.');
  };

  function setPaper(paper, btn, persist) {
    state.settings.paper = paper;
    document.body.classList.remove('paper-liso','paper-papel','paper-cuadricula','paper-lineas','paper-degradado');
    document.body.classList.add('paper-' + paper);
    syncPaperButtons();
    if (persist !== false) saveState();
  }
  window.setPaper = setPaper;
  function syncPaperButtons() {
    document.querySelectorAll('.option-pill[data-paper]').forEach(b => b.classList.toggle('active', b.dataset.paper === state.settings.paper));
  }

  function setFont(font, persist) {
    state.settings.font = font;
    let family = "'DM Sans', system-ui, -apple-system, sans-serif";
    let display = family;
    if (font === 'elegante') { family = "'Playfair Display', Georgia, serif"; display = family; }
    if (font === 'redondeada') { family = "'Nunito', system-ui, -apple-system, sans-serif"; display = family; }
    document.documentElement.style.setProperty('--font', family);
    document.documentElement.style.setProperty('--font-display', display);
    syncFontInputs();
    if (persist !== false) saveState();
  }
  window.setFont = setFont;
  function syncFontInputs() {
    document.querySelectorAll('input[data-font-option]').forEach(i => { i.checked = i.value === state.settings.font; });
  }

  window.saveSettings = function() {
    state.settings.voiceReplies = document.getElementById('settingVoiceReplies').checked;
    state.settings.autoListen = document.getElementById('settingAutoListen').checked;
    state.settings.autoReadPendingOnOpen = document.getElementById('settingAutoReadPending') ? document.getElementById('settingAutoReadPending').checked : state.settings.autoReadPendingOnOpen;
    state.settings.voiceRate = parseFloat(document.getElementById('settingVoiceRate').value) || 0.95;
    document.getElementById('rateValue').textContent = String(state.settings.voiceRate);
    const autoSeason = document.getElementById('settingAutoSeason');
    if (autoSeason) state.settings.autoSeasonTheme = autoSeason.checked;
    saveState();
    applyAutoSeason();
    if (state.settings.autoListen) startVoiceListening(true);
  };

  function updateMemoryNote() {
    const count = state.reminders.length;
    const last = new Date().toLocaleString('es-ES');
    document.getElementById('memoryNote').textContent = `Guardado automático activo. ${count} recordatorio(s) guardados en este dispositivo. Última actualización: ${last}.`;
  }
  // -------------------- Tonos (Web Audio) --------------------
  function ensureAudio() {
    if (!audioCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) audioCtx = new Ctx();
    }
    if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function playTone(name, volume) {
    if (name === 'archivo') { playCustomTone(volume); return; }
    const ctx = ensureAudio();
    if (!ctx) return;
    const v = Math.max(0.05, Math.min(1, volume || 0.7));
    const now = ctx.currentTime;
    const master = ctx.createGain();
    master.connect(ctx.destination);
    master.gain.setValueAtTime(0.0001, now);
    master.gain.exponentialRampToValueAtTime(v, now + 0.02);
    master.gain.exponentialRampToValueAtTime(0.0001, now + 1.8);

    const seq = toneSequence(name);
    seq.forEach((n, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = n.type || 'sine';
      o.frequency.setValueAtTime(n.f, now + n.t);
      if (n.f2) o.frequency.exponentialRampToValueAtTime(n.f2, now + n.t + n.d);
      g.gain.setValueAtTime(0.0001, now + n.t);
      g.gain.exponentialRampToValueAtTime(n.g || 0.9, now + n.t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, now + n.t + n.d);
      o.connect(g); g.connect(master);
      o.start(now + n.t);
      o.stop(now + n.t + n.d + 0.02);
    });
  }

  function toneSequence(name) {
    switch (name) {
      case 'campana':
        return [
          { f: 880, t: 0, d: 0.9, type: 'sine', g: 0.9 },
          { f: 1320, t: 0.08, d: 0.8, type: 'sine', g: 0.35 },
          { f: 660, t: 0.28, d: 1.1, type: 'sine', g: 0.5 }
        ];
      case 'digital':
        return [
          { f: 988, t: 0, d: 0.12, type: 'square', g: 0.18 },
          { f: 1318, t: 0.16, d: 0.12, type: 'square', g: 0.18 },
          { f: 1568, t: 0.32, d: 0.22, type: 'square', g: 0.16 }
        ];
      case 'melodia':
        return [
          { f: 523.25, t: 0, d: 0.22, type: 'sine', g: 0.7 },
          { f: 659.25, t: 0.22, d: 0.22, type: 'sine', g: 0.7 },
          { f: 783.99, t: 0.44, d: 0.28, type: 'sine', g: 0.7 },
          { f: 1046.5, t: 0.72, d: 0.45, type: 'sine', g: 0.55 }
        ];
      case 'brillo':
        return [
          { f: 1200, t: 0, d: 0.18, type: 'triangle', g: 0.5 },
          { f: 1800, t: 0.05, d: 0.35, type: 'sine', g: 0.35 },
          { f: 2400, t: 0.12, d: 0.5, type: 'sine', g: 0.18 }
        ];
      case 'suave':
      default:
        return [
          { f: 440, t: 0, d: 0.7, type: 'sine', g: 0.6 },
          { f: 660, t: 0.18, d: 0.8, type: 'sine', g: 0.35 },
          { f: 550, t: 0.5, d: 0.9, type: 'sine', g: 0.25 }
        ];
    }
  }

  window.previewTone = function() {
    const tone = document.getElementById('reminderTone').value || 'suave';
    playTone(tone, 0.6);
    showToast('Tono: ' + toneLabel(tone));
  };

  function ensureCustomAudio() {
    if (!customAudio) {
      customAudio = document.getElementById('customToneAudio');
      if (!customAudio) {
        customAudio = document.createElement('audio');
        customAudio.id = 'customToneAudio';
        customAudio.preload = 'auto';
        customAudio.style.display = 'none';
        document.body.appendChild(customAudio);
      }
    }
    return customAudio;
  }

  function syncToneUI() {
    const sel = document.getElementById('reminderTone');
    const row = document.getElementById('customToneRow');
    const nameEl = document.getElementById('customToneName');
    if (!sel || !row) return;
    row.style.display = sel.value === 'archivo' ? 'block' : 'none';
    if (nameEl) {
      nameEl.textContent = state.settings.customToneName
        ? 'Tono activo: ' + state.settings.customToneName
        : 'Puedes cargar un audio desde tu música o tonos.';
    }
  }

  window.onToneChange = function() {
    const sel = document.getElementById('reminderTone');
    if (!sel) return;
    syncToneUI();
    if (sel.value === 'archivo' && !state.settings.customToneData) {
      showToast('Carga un archivo de audio para activar «Mi música / tono».', 'warn');
      return;
    }
    state.settings.defaultTone = sel.value;
    saveState();
    try { playTone(sel.value, 0.6); } catch (e) {}
    showToast('Tono activado: ' + toneLabel(sel.value), 'success');
  };

  window.loadCustomToneFile = function(input) {
    const file = input && input.files && input.files[0];
    if (!file) return;
    if (file.size > 2.5 * 1024 * 1024) {
      showToast('El audio es muy grande (máximo 2.5 MB). Elige uno más corto.', 'warn');
      input.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      state.settings.customToneName = file.name;
      state.settings.customToneData = String(reader.result || '');
      state.settings.defaultTone = 'archivo';
      const select = document.getElementById('reminderTone');
      if (select) select.value = 'archivo';
      saveState('Tono personalizado guardado y activado.');
      const audio = ensureCustomAudio();
      audio.src = state.settings.customToneData;
      syncToneUI();
      try { playCustomTone(0.65); } catch (e) {}
    };
    reader.onerror = () => showToast('No se pudo cargar el archivo de audio.', 'warn');
    reader.readAsDataURL(file);
  };

  async function playCustomTone(volume) {
    const src = state.settings.customToneData;
    if (!src) {
      showToast('No hay un tono personalizado cargado.', 'warn');
      return false;
    }
    const audio = ensureCustomAudio();
    if (audio.src !== src) audio.src = src;
    audio.volume = Math.max(0.05, Math.min(1, volume || 0.8));
    audio.currentTime = 0;
    try {
      await audio.play();
      return true;
    } catch (e) {
      showToast('Toca la pantalla para permitir reproducir tu tono.', 'warn');
      return false;
    }
  }

  // -------------------- Voz (TTS) --------------------
  function speak(text, opts) {
    if (!('speechSynthesis' in window)) return false;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'es-ES';
    u.rate = opts && opts.rate ? opts.rate : (state.settings.voiceRate || 0.95);
    u.pitch = opts && opts.pitch ? opts.pitch : 1;
    u.volume = 1;
    const voices = window.speechSynthesis.getVoices();
    const es = voices.find(v => /es[-_]/i.test(v.lang)) || voices.find(v => /spanish/i.test(v.name));
    if (es) u.voice = es;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(u);
    return true;
  }

  function speakIfEnabled(text) {
    if (state.settings.voiceReplies) speak(text);
  }

  // Flotantes de pendientes al abrir, en orden, con lectura en voz alta
  function sortedPending() {
    return state.reminders
      .filter(r => !r.done)
      .slice()
      .sort((a, b) => (`${a.date}T${a.time || '00:00'}`).localeCompare(`${b.date}T${b.time || '00:00'}`));
  }

  function showPendingFloats(list) {
    const wrap = document.getElementById('toastWrap');
    if (!wrap) return;
    list.forEach((r, i) => {
      setTimeout(() => {
        const el = document.createElement('div');
        el.className = 'toast pending-float';
        const note = r.note ? `<br>${esc(r.note)}` : '';
        el.innerHTML = `<strong>${esc(r.title)}</strong>${note}<br><small>${esc(relativeDay(r.date))} · ${esc(fmtTime(r.time))}</small>`;
        wrap.appendChild(el);
        setTimeout(() => el.remove(), 9000 + i * 200);
      }, i * 350);
    });
  }

  function announcePendingInOrder() {
    if (pendingAnnounceDone) return;
    pendingAnnounceDone = true;
    const list = sortedPending();
    if (!list.length) return;
    showPendingFloats(list);
    if (!state.settings.autoReadPendingOnOpen) return;
    let i = 0;
    const next = () => {
      if (i >= list.length) return;
      const r = list[i++];
      speak(buildReminderSpeech(r), { rate: state.settings.voiceRate || 0.95 });
      const words = buildReminderSpeech(r).split(/\s+/).length;
      const ms = Math.max(3500, Math.min(14000, words * 420));
      pendingAnnounceTimer = setTimeout(next, ms + 400);
    };
    pendingAnnounceTimer = setTimeout(next, 1000);
  }

  window.testVoice = function() {
    const ok = speak('Hola, soy tu agenda. Estoy lista para recordarte lo importante.');
    if (!ok) showToast('La voz no está disponible en este navegador.', 'warn');
  };

  window.speakReminderById = function(id) {
    const r = state.reminders.find(x => x.id === id);
    if (!r) return;
    speak(buildReminderSpeech(r));
  };

  function buildReminderSpeech(r) {
    const when = `${relativeDay(r.date)} a las ${fmtTime(r.time)}`;
    const note = r.note ? `. ${r.note}` : '';
    return `Recordatorio: ${r.title}. ${when}${note}`;
  }
  // -------------------- Reconocimiento de voz --------------------
  function getSpeechRecognition() {
    return window.SpeechRecognition || window.webkitSpeechRecognition || null;
  }

  function ensureRecognition() {
    if (recognition) return recognition;
    const SR = getSpeechRecognition();
    if (!SR) return null;
    recognition = new SR();
    recognition.lang = 'es-ES';
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;

    recognition.onstart = () => {
      isListening = true;
      updateVoiceUI(true);
      const overlay = document.getElementById('voiceOverlay');
      document.getElementById('voiceOverlayTitle').textContent = listenMode === 'dictation' ? 'Dictando...' : 'Escuchando...';
      document.getElementById('voiceOverlayText').textContent = listenMode === 'dictation'
        ? 'Habla ahora. Tu voz se escribirá en el campo.'
        : 'Di "nuevo recordatorio", "mostrar pendientes", "abrir ajustes"...';
      document.getElementById('voiceTranscript').textContent = '"..."';
      overlay.classList.add('show');
      overlay.setAttribute('aria-hidden', 'false');
    };

    recognition.onresult = (event) => {
      let interim = '';
      let finalText = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const t = event.results[i][0].transcript;
        if (event.results[i].isFinal) finalText += t;
        else interim += t;
      }
      const shown = (finalText || interim).trim();
      if (shown) document.getElementById('voiceTranscript').textContent = `"${shown}"`;
      if (finalText.trim()) {
        handleVoiceResult(finalText.trim());
      }
    };

    recognition.onerror = (event) => {
      console.warn('Speech error', event.error);
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        showToast('Permiso de micrófono denegado. Actívalo para usar la voz.', 'warn');
        voiceRestartWanted = false;
      } else if (event.error === 'no-speech') {
        // will retry if wanted
      } else if (event.error !== 'aborted') {
        showToast('No se pudo escuchar bien. Intenta de nuevo.', 'warn');
      }
    };

    recognition.onend = () => {
      isListening = false;
      updateVoiceUI(false);
      // auto restart for command mode if enabled
      if (voiceRestartWanted && !manualStop && state.settings.autoListen && listenMode === 'command') {
        setTimeout(() => { if (voiceRestartWanted && !isListening) startVoiceListening(true); }, 500);
      } else {
        hideVoiceOverlay();
        if (listenMode === 'dictation') {
          listenMode = 'command';
          dictationTarget = null;
        }
      }
    };

    return recognition;
  }

  function updateVoiceUI(listening) {
    document.querySelectorAll('#micDot').forEach(d => d.classList.toggle('listening', listening));
    const label = document.getElementById('btnVoiceGlobalLabel');
    if (label) label.textContent = listening ? 'Escuchando...' : (state.settings.autoListen ? 'Voz activa' : 'Activar voz');
    const status = document.getElementById('voiceStatus');
    const statusText = document.getElementById('voiceStatusText');
    status.classList.toggle('listening', listening);
    statusText.textContent = listening ? 'Escuchando...' : (state.settings.autoListen ? 'Voz activa' : 'Voz lista');
    const orb = document.getElementById('voiceOrb');
    if (orb) orb.classList.toggle('listening', listening);
  }

  function hideVoiceOverlay() {
    const overlay = document.getElementById('voiceOverlay');
    // keep overlay visible briefly? no, just hide
    if (!isListening) {
      overlay.classList.remove('show');
      overlay.setAttribute('aria-hidden', 'true');
    }
  }

  function toggleVoiceListening() {
    if (isListening) { stopVoiceListening(); return; }
    startVoiceListening(false);
  }
  window.toggleVoiceListening = toggleVoiceListening;

  function openVoiceKeyboardFallback() {
    const overlay = document.getElementById('voiceOverlay');
    document.getElementById('voiceOverlayTitle').textContent = 'Escribe o dicta';
    document.getElementById('voiceOverlayText').textContent = 'Tu navegador no tiene reconocimiento de voz. Usa el micrófono del teclado del celular o escribe el comando.';
    document.getElementById('voiceTranscript').textContent = 'Ejemplo: nuevo recordatorio llamar a mamá mañana a las 8';
    overlay.classList.add('show');
    overlay.setAttribute('aria-hidden', 'false');
    setTimeout(() => { const el = document.getElementById('voiceTextInput'); if (el) el.focus(); }, 120);
  }

  window.submitVoiceText = function() {
    const el = document.getElementById('voiceTextInput');
    const value = (el ? el.value : '').trim();
    if (!value) { showToast('Escribe o dicta un comando primero.', 'warn'); return; }
    el.value = '';
    document.getElementById('voiceTranscript').textContent = `"${value}"`;
    handleVoiceResult(value);
    stopVoiceListening();
  };

  function startVoiceListening(auto) {
    const SR = getSpeechRecognition();
    if (!SR) {
      openVoiceKeyboardFallback();
      return;
    }
    const rec = ensureRecognition();
    if (!rec) return;
    manualStop = false;
    voiceRestartWanted = true;
    listenMode = 'command';
    dictationTarget = null;
    try {
      rec.start();
      if (!auto) speakIfEnabled('Te escucho.');
    } catch (e) {
      // sometimes already started
      console.warn(e);
    }
  }

  function stopVoiceListening() {
    manualStop = true;
    voiceRestartWanted = false;
    listenMode = 'command';
    dictationTarget = null;
    try { if (recognition) recognition.stop(); } catch (e) {}
    isListening = false;
    updateVoiceUI(false);
    const overlay = document.getElementById('voiceOverlay');
    overlay.classList.remove('show');
    overlay.setAttribute('aria-hidden', 'true');
  }
  window.stopVoiceListening = stopVoiceListening;

  function startDictationForNew() {
    showView('nuevo');
    setTimeout(() => dictateTo('reminderNote'), 250);
  }
  window.startDictationForNew = startDictationForNew;

  function dictateTo(fieldId) {
    const SR = getSpeechRecognition();
    if (!SR) {
      const field = document.getElementById(fieldId);
      if (field) {
        field.focus();
        try { field.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) {}
      }
      showToast('Usa el micrófono del teclado para dictar en este campo.', 'warn');
      return;
    }
    dictationTarget = fieldId;
    listenMode = 'dictation';
    manualStop = false;
    voiceRestartWanted = false; // dictation is one-shot
    const rec = ensureRecognition();
    if (!rec) return;
    // If already listening in command mode, restart as dictation
    try { rec.abort(); } catch (e) {}
    setTimeout(() => {
      try {
        rec.lang = 'es-ES';
        rec.start();
      } catch (e) {
        // try again
        try { recognition = null; ensureRecognition().start(); } catch (e2) { showToast('No se pudo iniciar el micrófono.', 'warn'); }
      }
    }, 220);
  }
  window.dictateTo = dictateTo;
  function handleVoiceResult(text) {
    const raw = text.trim();
    const lower = normalize(raw);

    if (listenMode === 'dictation' && dictationTarget) {
      const el = document.getElementById(dictationTarget);
      if (el) {
        const existing = el.value.trim();
        el.value = existing ? (existing + ' ' + raw) : raw;
        el.focus();
        showToast('Texto dictado agregado.', 'success');
      }
      listenMode = 'command';
      dictationTarget = null;
      manualStop = true;
      try { recognition && recognition.stop(); } catch (e) {}
      return;
    }

    // Command mode
    // quick navigation
    if (hasAny(lower, ['abrir ajustes', 'ir a ajustes', 'configuracion', 'configuración'])) {
      showView('ajustes'); respondVoice('Abriendo ajustes.'); return;
    }
    if (hasAny(lower, ['abrir cuaderno', 'ir al cuaderno', 'mi cuaderno', 'cuaderno'])) {
      showView('cuaderno'); respondVoice('Abriendo tu cuaderno.'); return;
    }
    if (hasAny(lower, ['abrir mi agenda', 'abrir agenda', 'usar agenda'])) {
      showView('inicio'); respondVoice('Abriendo Mi Agenda.'); return;
    }
    if (hasAny(lower, ['mostrar pendientes', 'ver pendientes', 'abrir pendientes', 'pendientes'])) {
      showView('recordatorios'); setFilter('pendientes', document.querySelector('.chip[data-filter="pendientes"]')); respondVoice('Mostrando tus recordatorios pendientes.'); return;
    }
    if (hasAny(lower, ['mostrar recordatorios', 'ver recordatorios', 'abrir lista', 'ver lista', 'mis recordatorios'])) {
      showView('recordatorios'); setFilter('todos', document.querySelector('.chip[data-filter="todos"]')); respondVoice('Mostrando tus recordatorios.'); return;
    }
    if (hasAny(lower, ['abrir inicio', 'ir a inicio', 'inicio'])) {
      showView('inicio'); respondVoice('Volviendo al inicio.'); return;
    }
    if (hasAny(lower, ['nuevo recordatorio', 'crear recordatorio', 'agregar recordatorio', 'anadir recordatorio', 'añadir recordatorio'])) {
      // if they also gave content, try to parse
      const parsed = parseReminderFromSpeech(raw);
      showView('nuevo');
      if (parsed.title) {
        fillFormFromParsed(parsed);
        respondVoice('Listo, completé el recordatorio con lo que dijiste. Revisa y guarda.');
      } else {
        respondVoice('Perfecto. Dime el título del recordatorio.');
      }
      return;
    }

    // Try to interpret as a reminder dictation
    const parsed = parseReminderFromSpeech(raw);
    if (parsed.title) {
      showView('nuevo');
      fillFormFromParsed(parsed);
      respondVoice('Entendido. Preparé tu recordatorio. Revisa la fecha y hora, luego guarda.');
      return;
    }

    // fallback: put into note/title
    showView('nuevo');
    document.getElementById('reminderTitle').value = raw.slice(0, 80);
    respondVoice('No reconocí un comando, pero guardé lo que dijiste como título. Puedes ajustarlo y guardar.');
  }

  function respondVoice(text) {
    showToast(text);
    speakIfEnabled(text);
  }

  function normalize(s) {
    return s.toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^\w\s:]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }
  function hasAny(text, arr) { return arr.some(a => text.includes(normalize(a))); }

  function parseReminderFromSpeech(raw) {
    let text = raw.trim();
    let lower = normalize(text);
    // remove wake words / prefixes
    lower = lower.replace(/^(hola agenda|oye agenda|agenda|hey agenda)\s*/,'').trim();
    text = text.replace(/^(hola agenda|oye agenda|agenda|hey agenda)[, ]*/i,'').trim();
    lower = lower.replace(/^(nuevo recordatorio|crear recordatorio|agregar recordatorio|anadir recordatorio|recordarme|recuerdame|recuerda|recordatorio)\s*/,'').trim();
    text = text.replace(/^(nuevo recordatorio|crear recordatorio|agregar recordatorio|añadir recordatorio|anadir recordatorio|recordarme|recuérdame|recuerda|recordatorio)[, ]*/i,'').trim();

    let date = todayISO();
    let time = '';
    let title = text;

    // date words
    if (/\bmanana\b/.test(lower)) {
      const d = new Date(); d.setDate(d.getDate()+1);
      date = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
    } else if (/\bpasado manana\b/.test(lower)) {
      const d = new Date(); d.setDate(d.getDate()+2);
      date = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
    } else if (/\bhoy\b/.test(lower)) {
      date = todayISO();
    }

    // time: "a las 8", "a las 8:30", "a las 8 30", "18:00"
    let m = lower.match(/\b(?:a las|alas|a la|la|las)?\s*(\d{1,2})(?::|[ ]| y )(\d{2})\b/);
    if (m) {
      let hh = parseInt(m[1],10); let mm = parseInt(m[2],10);
      if (/\b(pm|tarde|noche)\b/.test(lower) && hh < 12) hh += 12;
      if (/\b(am|manana)\b/.test(lower) && hh === 12) hh = 0;
      if (hh >= 0 && hh < 24 && mm >= 0 && mm < 60) time = `${String(hh).padStart(2,'0')}:${String(mm).padStart(2,'0')}`;
    } else {
      m = lower.match(/\b(?:a las|alas|a la)\s*(\d{1,2})(?:\s*(?:am|pm|de la manana|de la tarde|de la noche))?\b/);
      if (m) {
        let hh = parseInt(m[1],10); let mm = 0;
        if (/\bpm\b/.test(lower) || (/\b(tarde|noche)\b/.test(lower) && hh < 12)) { if (hh < 12) hh += 12; }
        if (/\bam\b/.test(lower) && hh === 12) hh = 0;
        if (hh >= 0 && hh < 24) time = `${String(hh).padStart(2,'0')}:${String(mm).padStart(2,'0')}`;
      }
    }

    // clean title
    title = title
      .replace(/\b(hoy|mañana|manana|pasado mañana|pasado manana)\b/ig, ' ')
      .replace(/\b(a las|alas|a la)\s*\d{1,2}(?::|\s)?(\d{2})?\s*(am|pm|de la mañana|de la manana|de la tarde|de la noche)?\b/ig, ' ')
      .replace(/\b(\d{1,2}:\d{2})\b/g, ' ')
      .replace(/^(que|de|para)\s+/i, '')
      .replace(/\s+/g, ' ')
      .trim();

    // Capitalize
    if (title) title = title.charAt(0).toUpperCase() + title.slice(1);
    if (title.length > 80) title = title.slice(0, 80).trim();

    return { title, date, time, note: raw.trim() };
  }

  function fillFormFromParsed(p) {
    if (p.title) document.getElementById('reminderTitle').value = p.title;
    if (p.date) document.getElementById('reminderDate').value = p.date;
    if (p.time) document.getElementById('reminderTime').value = p.time;
    if (p.note) {
      const noteEl = document.getElementById('reminderNote');
      if (!noteEl.value.trim()) noteEl.value = p.note;
    }
  }
  // -------------------- Alarmas / avisos --------------------
  function checkReminders() {
    const now = new Date();
    const curDate = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}`;
    const curHM = `${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}`;
    const keyNow = `${curDate}T${curHM}`;

    state.reminders.forEach(r => {
      if (r.done) return;
      if (r.date !== curDate || r.time !== curHM) return;
      if (lastTriggeredMinute[r.id] === keyNow) return;
      if (r.notifiedAt === keyNow) return;
      // trigger
      lastTriggeredMinute[r.id] = keyNow;
      r.notifiedAt = keyNow;
      storage.setItem(STORAGE_KEY, JSON.stringify(state));
      triggerAlarm(r);
    });
  }

  function triggerAlarm(r) {
    activeAlarmId = r.id;
    document.getElementById('alarmTitle').textContent = r.title || 'Recordatorio';
    document.getElementById('alarmNote').textContent = r.note || 'Es hora de tu recordatorio.';
    document.getElementById('alarmTime').textContent = `${relativeDay(r.date)} · ${fmtTime(r.time)}`;
    const overlay = document.getElementById('alarmOverlay');
    overlay.classList.add('show');
    overlay.setAttribute('aria-hidden', 'false');

    playTone(r.tone || 'suave', 0.75);
    // repeat tone softly
    setTimeout(() => { if (activeAlarmId === r.id) playTone(r.tone || 'suave', 0.45); }, 1800);

    if (r.voice !== false) {
      setTimeout(() => {
        speak(buildReminderSpeech(r), { rate: state.settings.voiceRate || 0.95 });
      }, 700);
    }

    showBrowserNotification(r);
    renderHome();
    renderReminders();
  }

  window.dismissAlarm = function() {
    const overlay = document.getElementById('alarmOverlay');
    overlay.classList.remove('show');
    overlay.setAttribute('aria-hidden', 'true');
    if (activeAlarmId) {
      // mark as done? keep as pending? better keep as notified but not auto-done; user may want history
      // We'll mark done for convenience
      const r = state.reminders.find(x => x.id === activeAlarmId);
      if (r) { r.done = true; saveState(); renderHome(); renderReminders(); }
    }
    activeAlarmId = null;
    try { window.speechSynthesis.cancel(); } catch (e) {}
  };

  window.snoozeAlarm = function() {
    if (!activeAlarmId) { dismissAlarmOverlayOnly(); return; }
    const r = state.reminders.find(x => x.id === activeAlarmId);
    if (r) {
      const d = new Date(Date.now() + 5 * 60000);
      r.date = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
      r.time = `${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`;
      r.done = false;
      r.notifiedAt = null;
      saveState('Pospuesto 5 minutos.');
      renderHome(); renderReminders();
    }
    dismissAlarmOverlayOnly();
  };

  function dismissAlarmOverlayOnly() {
    const overlay = document.getElementById('alarmOverlay');
    overlay.classList.remove('show');
    overlay.setAttribute('aria-hidden', 'true');
    activeAlarmId = null;
    try { window.speechSynthesis.cancel(); } catch (e) {}
  }

  function showBrowserNotification(r) {
    if (!('Notification' in window)) return;
    if (Notification.permission !== 'granted') return;
    try {
      const n = new Notification('Mi Agenda: ' + r.title, {
        body: r.note || `Es hora: ${fmtTime(r.time)}`,
        tag: r.id,
        renotify: true
      });
      n.onclick = () => { window.focus(); n.close(); };
    } catch (e) { /* ignore */ }
  }

  window.requestNotificationPermission = async function() {
    if (!('Notification' in window)) {
      showToast('Este navegador no soporta notificaciones.', 'warn');
      updateNotifStatus();
      return;
    }
    try {
      const perm = await Notification.requestPermission();
      updateNotifStatus();
      if (perm === 'granted') showToast('Notificaciones activadas.', 'success');
      else showToast('No se concedieron notificaciones.', 'warn');
    } catch (e) {
      showToast('No se pudo solicitar permiso.', 'warn');
    }
  };

  function updateNotifStatus() {
    const el = document.getElementById('notifStatus');
    if (!('Notification' in window)) { el.textContent = 'Notificaciones: no disponibles en este navegador.'; return; }
    const map = { granted: 'activadas', denied: 'bloqueadas', default: 'sin solicitar' };
    el.textContent = `Notificaciones: ${map[Notification.permission] || Notification.permission}.`;
  }
  // -------------------- Datos --------------------
  window.exportData = function() {
    const data = JSON.stringify(state, null, 2);
    const blob = new Blob([data], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'miagenda-copia.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast('Copia exportada.', 'success');
  };

  window.confirmReset = function() {
    if (!confirm('Esto borrará tus recordatorios y ajustes guardados en este dispositivo. ¿Continuar?')) return;
    storage.removeItem(STORAGE_KEY);
    state = { reminders: [], settings: { ...DEFAULT_SETTINGS, customColors: { ...DEFAULT_SETTINGS.customColors } } };
    saveState();
    applySettings();
    syncToneUI();
    resetForm();
    renderHome();
    renderReminders();
    showView('inicio');
    showToast('Mi Agenda se restableció.', 'success');
  };

  // -------------------- Init --------------------
  function init() {
    applySettings();
    syncToneUI();
    resetForm();
    renderHome();
    renderReminders();
    updateClock();
    updateNextReminderLabel();
    setInterval(updateClock, 1000);
    setInterval(checkReminders, 20000);
    setInterval(updateNextReminderLabel, 30000);
    // check soon after load
    setTimeout(checkReminders, 1500);

    // unlock audio on first gesture
    const unlock = () => { ensureAudio(); document.removeEventListener('click', unlock); document.removeEventListener('touchstart', unlock); };
    document.addEventListener('click', unlock);
    document.addEventListener('touchstart', unlock);

    // keep form date min not enforced (allow past edits), but default is today
    document.getElementById('reminderDate').value = todayISO();

    // show current view state
    showView('inicio');

    const requestedView = new URLSearchParams(location.search).get('view');
    if (requestedView && ['inicio', 'recordatorios', 'cuaderno', 'nuevo', 'ajustes'].includes(requestedView)) {
      showView(requestedView);
    }

    if (DEMO_MODE) {
      const badge = document.createElement('div');
      badge.style.cssText = 'position:fixed;top:10px;left:50%;transform:translateX(-50%);z-index:9998;background:#2f6f6a;color:#fff;padding:8px 14px;border-radius:999px;font:700 12px system-ui,sans-serif;box-shadow:0 4px 14px rgba(0,0,0,.2);';
      badge.textContent = 'DEMO · datos de ejemplo';
      document.body.appendChild(badge);
      showToast('Modo demo: datos de ejemplo. Tus recordatorios reales no se mezclan.', 'success');
    }

    // restore auto-listen preference? (do not auto-start without gesture on mobile, just reflect UI)
    updateVoiceUI(false);
    const announceOnGesture = () => announcePendingInOrder();
    document.addEventListener('click', announceOnGesture, { once: true });
    document.addEventListener('touchstart', announceOnGesture, { once: true });
    setTimeout(announcePendingInOrder, 1200);
    if (state.settings.autoListen) {
      document.getElementById('voiceStatusText').textContent = 'Voz activa';
      // Actual auto start may be blocked by browser policies; user can tap.
    }

    // service worker solo en http/https (en archivos file:// no aplica)
    if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  function showFatalError(err) {
    console.error('Mi Agenda no pudo iniciar:', err);
    try {
      const box = document.createElement('div');
      box.style.cssText = 'position:fixed;left:12px;right:12px;bottom:12px;z-index:9999;background:#a45a4f;color:#fff;padding:14px 16px;border-radius:12px;font:14px system-ui,sans-serif;line-height:1.5;';
      box.textContent = 'No se pudo iniciar Mi Agenda en este navegador. Abre el archivo con Chrome y comprueba que termine en .html';
      document.body.appendChild(box);
    } catch (e) {}
  }

  function boot() {
    try { init(); } catch (err) { showFatalError(err); }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

})();









