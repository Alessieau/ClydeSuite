(() => {
  const STORE_KEY = 'clydesuite_store_v2';
  const SOUND_KEY = 'clydesuite_sound_v1';
  const KEY_SOUND_KEY = 'clydesuite_keysound_v1';
  let items = [];
  let activeId = null;
  let hubFilter = 'all';
  let saveTimer = null;
  let toastTimer = null;
  let soundEnabled = localStorage.getItem(SOUND_KEY) !== 'off';
  let keySoundEnabled = localStorage.getItem(KEY_SOUND_KEY) === 'on';
  let audioCtx = null;
  let lockMode = null;
  let pendingDecryptPath = null;
  let pendingRenameId = null;
  let selectedWriteImg = null;
  let imgPickerTarget = 'write';

  // --- Smooth Splash Screen Hide (visible ASCII fill animation) ---
  const splashScreen = document.getElementById('splashScreen');
  window.addEventListener('load', () => {
    setTimeout(() => {
      if (splashScreen) splashScreen.classList.add('hide');
    }, 1200);
  });

  // --- Native WebView2 Bridge ---
  function postNative(payload) {
    if (window.chrome && window.chrome.webview) {
      window.chrome.webview.postMessage(payload);
    }
  }

  if (window.chrome && window.chrome.webview) {
    window.chrome.webview.addEventListener('message', (e) => {
      const msg = e.data;
      if (!msg || !msg.action) return;
      if (msg.action === 'ramStats') {
        document.getElementById('ramValue').textContent = `${msg.privateMb} Mo`;
      } else if (msg.action === 'fileOpened') {
        importOpenedFile(msg);
      } else if (msg.action === 'promptDecrypt') {
        openLockModal('decrypt', msg.path, `Déverrouiller « ${msg.name} »`);
      } else if (msg.action === 'fileSaved') {
        playSound('save');
        showToast(msg.encrypted ? 'Document chiffré AES-256 enregistré' : 'Fichier exporté');
      } else if (msg.action === 'pdfExported') {
        playSound(msg.success ? 'save' : 'error');
        showToast(msg.success ? 'Export PDF réussi' : 'Échec de l’export PDF');
      } else if (msg.action === 'error') {
        playSound('error');
        showToast(msg.message || 'Une erreur est survenue');
      }
    });
  }

  // --- Web Audio Tactile Micro-Sounds ---
  function getAudioCtx() {
    if (!audioCtx && (window.AudioContext || window.webkitAudioContext)) {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    }
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
    return audioCtx;
  }

  function playSound(kind) {
    if (!soundEnabled) return;
    const ctx = getAudioCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);

    if (kind === 'tap') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(220, now + 0.018);
      gain.gain.setValueAtTime(0.03, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.02);
      osc.start(now); osc.stop(now + 0.022);
    } else if (kind === 'switch') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(340, now);
      osc.frequency.exponentialRampToValueAtTime(510, now + 0.045);
      gain.gain.setValueAtTime(0.024, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);
      osc.start(now); osc.stop(now + 0.06);
    } else if (kind === 'script') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(760, now);
      osc.frequency.exponentialRampToValueAtTime(1120, now + 0.024);
      gain.gain.setValueAtTime(0.028, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.028);
      osc.start(now); osc.stop(now + 0.03);
    } else if (kind === 'save') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(523.25, now);
      osc.frequency.setValueAtTime(783.99, now + 0.055);
      gain.gain.setValueAtTime(0.032, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
      osc.start(now); osc.stop(now + 0.15);
    } else if (kind === 'error') {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(190, now);
      osc.frequency.exponentialRampToValueAtTime(130, now + 0.1);
      gain.gain.setValueAtTime(0.025, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);
      osc.start(now); osc.stop(now + 0.12);
    }
  }

  function playKeySound(isEnterOrSpace) {
    if (!keySoundEnabled) return;
    const ctx = getAudioCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    const jitter = 0.92 + Math.random() * 0.16;
    osc.type = 'triangle';
    const baseFreq = isEnterOrSpace ? 155 : 230;
    osc.frequency.setValueAtTime(baseFreq * jitter, now);
    osc.frequency.exponentialRampToValueAtTime(75, now + 0.025);
    gain.gain.setValueAtTime(0.055, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.03);
    osc.start(now);
    osc.stop(now + 0.032);
  }

  // Settings Modal & 7-Click Secret Keyboard Sound Toggle
  const settingsModal = document.getElementById('settingsModal');
  const swUiSound = document.getElementById('swUiSound');
  const swKeySound = document.getElementById('swKeySound');
  const swSpellcheck = document.getElementById('swSpellcheck');
  const swLightPaper = document.getElementById('swLightPaper');

  function syncSettingsUi() {
    swUiSound?.classList.toggle('on', soundEnabled);
    swKeySound?.classList.toggle('on', keySoundEnabled);
    swSpellcheck?.classList.toggle('on', writeEditor.spellcheck);
    swLightPaper?.classList.toggle('on', document.body.classList.contains('paper-light'));
  }

  document.getElementById('btnSettings')?.addEventListener('click', () => {
    syncSettingsUi();
    settingsModal.classList.add('open');
  });
  document.getElementById('btnSettingsClose')?.addEventListener('click', () => settingsModal.classList.remove('open'));

  swUiSound?.addEventListener('click', () => {
    soundEnabled = !soundEnabled;
    localStorage.setItem(SOUND_KEY, soundEnabled ? 'on' : 'off');
    syncSettingsUi();
    if (soundEnabled) playSound('tap');
  });
  swKeySound?.addEventListener('click', () => {
    keySoundEnabled = !keySoundEnabled;
    localStorage.setItem(KEY_SOUND_KEY, keySoundEnabled ? 'on' : 'off');
    syncSettingsUi();
    if (keySoundEnabled) playKeySound(false);
    showToast(keySoundEnabled ? 'Sons clavier activés' : 'Sons clavier désactivés');
  });
  swSpellcheck?.addEventListener('click', () => {
    writeEditor.spellcheck = !writeEditor.spellcheck;
    syncSettingsUi();
  });
  swLightPaper?.addEventListener('click', () => {
    document.body.classList.toggle('paper-light');
    syncSettingsUi();
  });

  // 7-click Easter Egg on ClydeSuite brand title
  let brandClicks = 0;
  let brandClickTimer = null;
  document.getElementById('brandSecretBtn')?.addEventListener('click', () => {
    brandClicks++;
    clearTimeout(brandClickTimer);
    brandClickTimer = setTimeout(() => { brandClicks = 0; }, 2400);
    if (brandClicks >= 7) {
      brandClicks = 0;
      keySoundEnabled = !keySoundEnabled;
      localStorage.setItem(KEY_SOUND_KEY, keySoundEnabled ? 'on' : 'off');
      syncSettingsUi();
      playSound('save');
      showToast(keySoundEnabled ? 'Clavier mécanique activé (7 clics)' : 'Clavier mécanique désactivé');
    }
  });

  document.addEventListener('keydown', (e) => {
    if (!e.ctrlKey && !e.altKey && !e.metaKey && e.target.closest('#writeEditor, #sheetTable, #slideTitleEdit, #slideBodyEdit')) {
      playKeySound(e.key === 'Enter' || e.key === ' ');
    }
  });

  document.addEventListener('pointerdown', (e) => {
    if (e.button === 0 && e.target.closest('.tactile')) playSound('tap');
  });

  // --- Dynamic Island Toast ---
  const toastEl = document.getElementById('iosToast');
  const toastMsgEl = document.getElementById('iosToastMsg');
  function showToast(msg) {
    toastMsgEl.textContent = msg;
    toastEl.classList.remove('show');
    void toastEl.offsetWidth;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2300);
  }

  // --- Security: Escaping & HTML Sanitization ---
  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function sanitizeHtml(dirtyHtml) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(String(dirtyHtml ?? ''), 'text/html');
    ['script', 'iframe', 'object', 'embed', 'link', 'meta', 'style', 'base', 'form'].forEach(tag => {
      doc.querySelectorAll(tag).forEach(el => el.remove());
    });
    doc.querySelectorAll('*').forEach(el => {
      for (const attr of [...el.attributes]) {
        const name = attr.name.toLowerCase();
        const val = attr.value.trim().toLowerCase();
        if (name.startsWith('on')) el.removeAttribute(attr.name);
        if ((name === 'href' || name === 'src') && (val.startsWith('javascript:') || val.startsWith('data:text/html'))) {
          el.removeAttribute(attr.name);
        }
      }
    });
    return doc.body.innerHTML || '<p></p>';
  }

  // --- Lightweight Image Compressor (keeps RAM & storage low) ---
  function processImageFile(file, maxWidth, callback) {
    if (!file || !file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        const scale = img.width > maxWidth ? maxWidth / img.width : 1;
        const w = Math.round(img.width * scale);
        const h = Math.round(img.height * scale);
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);
        const outUrl = canvas.toDataURL('image/webp', 0.86);
        callback(outUrl);
      };
      img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
  }

  const imgFileInput = document.getElementById('imgFileInput');
  imgFileInput.addEventListener('change', () => {
    const file = imgFileInput.files?.[0];
    if (!file) return;
    insertImageIntoTarget(file, imgPickerTarget);
    imgFileInput.value = '';
  });

  function triggerImagePicker(target) {
    imgPickerTarget = target;
    imgFileInput.click();
  }

  function insertImageIntoTarget(file, target, targetCellRef = null) {
    const maxW = target === 'sheet' ? 240 : 1200;
    processImageFile(file, maxW, (dataUrl) => {
      if (target === 'write') {
        writeEditor.focus();
        document.execCommand('insertHTML', false, `<img class="clyde-img" src="${dataUrl}" style="width:65%" alt="Image" /><p><br></p>`);
        writeEditor.dispatchEvent(new Event('input'));
        playSound('save');
        showToast('Image insérée dans le texte');
      } else if (target === 'sheet') {
        const item = items.find(i => i.id === activeId);
        if (!item) return;
        const ref = targetCellRef || selectedCell;
        if (!item.images) item.images = {};
        item.images[ref] = dataUrl;
        delete item.cells[ref];
        item.updatedAt = Date.now();
        scheduleSave();
        renderSheetGrid(item);
        playSound('save');
        showToast(`Image insérée en ${ref}`);
      } else if (target === 'slide') {
        const item = items.find(i => i.id === activeId);
        if (!item || !item.slides[activeSlideIdx]) return;
        item.slides[activeSlideIdx].image = dataUrl;
        item.updatedAt = Date.now();
        scheduleSave();
        renderSlides(item);
        playSound('save');
        showToast('Image ajoutée à la diapositive');
      }
    });
  }

  // --- Store ---
  function loadStore() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (raw) items = JSON.parse(raw);
    } catch { items = []; }

    if (!items.length) {
      items = [
        {
          id: 'w_1', type: 'write', title: 'Notes de Chimie & Maths', updatedAt: Date.now(), pinned: true,
          content: '<h1>Bienvenue dans ClydeSuite</h1><p>Testez nos fonctionnalités modernes directement :</p><ul><li>Chimie &amp; bases : tapez <code>H_2O</code>, <code>log_{10}</code> ou <code>x^2</code> → H<sub>2</sub>O, log<sub>10</sub>, x<sup>2</sup>.</li><li>Menu rapide : tapez <code>/</code> sur une ligne pour insérer une checklist, un encadré ou un tableau.</li><li>Images : glissez-déposez une image depuis Windows (ou <code>Ctrl+V</code>) !</li></ul>'
        },
        {
          id: 's_1', type: 'sheet', title: 'Budget & Prévisions', updatedAt: Date.now() - 60000, pinned: false, rows: 24,
          cells: { A1: 'Poste', B1: 'Montant', A2: 'Logement', B2: '850', A3: 'Alimentation', B3: '340', A4: 'Transports', B4: '75', A5: 'Total', B5: '=SUM(B2:B4)', A6: 'Moyenne', B6: '=AVG(B2:B4)' },
          styles: { A1: 'bold', B1: 'bold', A5: 'bold', B5: 'bold' },
          images: {}
        },
        {
          id: 'p_1', type: 'slide', title: 'Présentation ClydeSuite', updatedAt: Date.now() - 120000, pinned: false, theme: 'dark',
          slides: [
            { title: 'ClydeSuite', body: 'Une suite bureautique native, fluide et ultra-légère en RAM.' },
            { title: 'Sécurité AES-256-GCM', body: 'Chiffrez vos documents sensibles localement en .clydelock.' }
          ]
        }
      ];
      persistNow();
    }
  }

  function persistNow() {
    localStorage.setItem(STORE_KEY, JSON.stringify(items));
  }

  function scheduleSave(onDone) {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      persistNow();
      if (onDone) onDone();
    }, 350);
  }

  // --- Navigation ---
  function switchView(viewName) {
    document.querySelectorAll('.view').forEach(v => v.classList.remove('active', 'view-enter'));
    const target = document.getElementById(`view-${viewName}`);
    if (target) target.classList.add('active', 'view-enter');
    document.querySelectorAll('.nav-item').forEach(n => n.classList.toggle('active', n.dataset.view === viewName));
    hideImgFloatBar();
    playSound('switch');
    if (viewName === 'hub') {
      postNative({ action: 'setTitle', title: 'ClydeSuite' });
      renderHub();
    }
  }

  document.querySelectorAll('.nav-item').forEach(btn => {
    btn.addEventListener('click', () => {
      const v = btn.dataset.view;
      if (v === 'hub') switchView('hub');
      else {
        const first = items.find(i => i.type === v);
        if (first) openItem(first.id);
        else createItem(v);
      }
    });
  });
  document.querySelectorAll('[data-back="hub"]').forEach(btn => btn.addEventListener('click', () => switchView('hub')));

  // --- Hub ---
  const hubSearchInput = document.getElementById('hubSearchInput');
  document.querySelectorAll('#hubFilterBar .seg-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#hubFilterBar .seg-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      hubFilter = btn.dataset.filter;
      renderHub();
    });
  });
  hubSearchInput.addEventListener('input', renderHub);

  function renderHub() {
    const grid = document.getElementById('hubFilesGrid');
    const mini = document.getElementById('recentMiniList');
    grid.innerHTML = '';
    mini.innerHTML = '';

    document.getElementById('badgeWrite').textContent = items.filter(i => i.type === 'write').length;
    document.getElementById('badgeSheet').textContent = items.filter(i => i.type === 'sheet').length;
    document.getElementById('badgeSlide').textContent = items.filter(i => i.type === 'slide').length;

    const q = hubSearchInput.value.trim().toLowerCase();
    const sorted = [...items].sort((a, b) => b.updatedAt - a.updatedAt);

    sorted
      .filter(it => {
        if (hubFilter === 'pinned' && !it.pinned) return false;
        if ((hubFilter === 'write' || hubFilter === 'sheet' || hubFilter === 'slide') && it.type !== hubFilter) return false;
        if (q && !it.title.toLowerCase().includes(q)) return false;
        return true;
      })
      .forEach(item => {
        const badgeColor = item.type === 'write' ? 'icon-write' : item.type === 'sheet' ? 'icon-sheet' : 'icon-slide';
        const label = item.type === 'write' ? 'Write' : item.type === 'sheet' ? 'Sheet' : 'Slide';
        const timeStr = new Date(item.updatedAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

        const card = document.createElement('div');
        card.className = 'file-card tactile';
        card.dataset.docId = item.id;
        card.innerHTML = `
          <div class="file-card-top">
            <span class="file-type-pill ${badgeColor}">${label}</span>
            <button class="file-pin tactile ${item.pinned ? 'pinned' : ''}" title="Favori">★</button>
          </div>
          <div class="file-card-title">${escapeHtml(item.title)}</div>
          <div class="file-card-meta">Modifié à ${timeStr}</div>
        `;
        card.addEventListener('click', (e) => {
          if (e.target.classList.contains('file-pin')) {
            item.pinned = !item.pinned;
            persistNow();
            renderHub();
            return;
          }
          openItem(item.id);
        });
        grid.appendChild(card);
      });

    sorted.slice(0, 8).forEach(item => {
      const m = document.createElement('div');
      m.className = 'mini-doc tactile';
      m.dataset.docId = item.id;
      const dotColor = item.type === 'write' ? 'var(--accent)' : item.type === 'sheet' ? 'var(--green)' : 'var(--blue)';
      m.innerHTML = `<span style="width:7px;height:7px;border-radius:50%;background:${dotColor};flex-shrink:0"></span><span class="mini-doc-title">${escapeHtml(item.title)}</span>`;
      m.addEventListener('click', () => openItem(item.id));
      mini.appendChild(m);
    });
  }

  function createItem(type) {
    const id = `${type[0]}_${Date.now()}`;
    const base = { id, type, updatedAt: Date.now(), pinned: false };
    if (type === 'write') items.unshift({ ...base, title: 'Nouveau document', content: '<p></p>' });
    if (type === 'sheet') items.unshift({ ...base, title: 'Nouvelle feuille', rows: 24, cells: {}, styles: {}, images: {} });
    if (type === 'slide') items.unshift({ ...base, title: 'Nouvelle présentation', theme: 'dark', slides: [{ title: 'Titre', body: 'Sous-titre...' }] });
    persistNow();
    renderHub();
    openItem(id);
  }

  document.getElementById('createWrite').addEventListener('click', () => createItem('write'));
  document.getElementById('createSheet').addEventListener('click', () => createItem('sheet'));
  document.getElementById('createSlide').addEventListener('click', () => createItem('slide'));
  document.getElementById('btnHubOpen').addEventListener('click', () => postNative({ action: 'openFile' }));

  function importOpenedFile(msg) {
    if (msg.ext === '.csv') {
      const cells = {};
      const lines = msg.content.replace(/^\uFEFF/, '').split(/\r?\n/);
      lines.forEach((line, rIdx) => {
        if (!line.trim()) return;
        const cols = line.split(',').map(c => c.replace(/^"|"$/g, '').replace(/""/g, '"'));
        cols.forEach((val, cIdx) => {
          if (cIdx < 12) cells[String.fromCharCode(65 + cIdx) + (rIdx + 1)] = val;
        });
      });
      const it = { id: `s_${Date.now()}`, type: 'sheet', title: msg.name || 'Import CSV', updatedAt: Date.now(), pinned: false, rows: Math.max(24, lines.length + 4), cells, styles: {}, images: {} };
      items.unshift(it);
      persistNow();
      openItem(it.id);
      showToast('Tableau CSV importé');
      return;
    }

    const html = msg.ext === '.txt' || msg.ext === '.md'
      ? `<p>${escapeHtml(msg.content).replace(/\n/g, '</p><p>')}</p>`
      : sanitizeHtml(msg.content);

    const it = { id: `w_${Date.now()}`, type: 'write', title: msg.name || 'Document importé', updatedAt: Date.now(), pinned: false, content: html };
    items.unshift(it);
    persistNow();
    openItem(it.id);
    showToast('Document ouvert');
  }

  function openItem(id) {
    const item = items.find(i => i.id === id);
    if (!item) return;
    activeId = id;
    postNative({ action: 'setTitle', title: `${item.title} — ClydeSuite` });
    if (item.type === 'write') openWrite(item);
    if (item.type === 'sheet') openSheet(item);
    if (item.type === 'slide') openSlide(item);
  }

  // --- Universal Apple / iOS Right-Click Context Menu ---
  const ctxMenu = document.getElementById('iosContextMenu');

  function showContextMenu(x, y, entries) {
    ctxMenu.innerHTML = '';
    entries.forEach(ent => {
      if (ent === '---') {
        const sep = document.createElement('div');
        sep.className = 'ctx-sep';
        ctxMenu.appendChild(sep);
        return;
      }
      const btn = document.createElement('button');
      btn.className = 'ctx-item tactile' + (ent.danger ? ' danger' : '');
      btn.innerHTML = `<span>${escapeHtml(ent.label)}</span>${ent.kbd ? `<span class="ctx-kbd">${escapeHtml(ent.kbd)}</span>` : ''}`;
      btn.addEventListener('click', () => {
        ctxMenu.classList.remove('open');
        ent.run();
      });
      ctxMenu.appendChild(btn);
    });

    ctxMenu.style.left = Math.min(x, window.innerWidth - 220) + 'px';
    ctxMenu.style.top = Math.min(y, window.innerHeight - Math.min(340, entries.length * 36 + 20)) + 'px';
    ctxMenu.classList.add('open');
    playSound('tap');
  }

  document.addEventListener('click', (e) => {
    if (!e.target.closest('#iosContextMenu')) ctxMenu.classList.remove('open');
  });

  document.addEventListener('contextmenu', (e) => {
    e.preventDefault();

    // 1. Hub card or Sidebar recent item
    const docEl = e.target.closest('[data-doc-id]');
    if (docEl) {
      const id = docEl.dataset.docId;
      const item = items.find(i => i.id === id);
      if (!item) return;
      showContextMenu(e.clientX, e.clientY, [
        { label: 'Ouvrir', run: () => openItem(id) },
        { label: 'Renommer', run: () => openRenameModal(id) },
        { label: item.pinned ? 'Retirer des favoris' : 'Épingler en favori', run: () => { item.pinned = !item.pinned; persistNow(); renderHub(); } },
        { label: 'Dupliquer', run: () => duplicateItem(id) },
        '---',
        { label: 'Supprimer', danger: true, run: () => { items = items.filter(i => i.id !== id); persistNow(); renderHub(); showToast('Document supprimé'); } }
      ]);
      return;
    }

    // 2. Inside ClydeWrite editor
    if (e.target.closest('#writeEditor')) {
      showContextMenu(e.clientX, e.clientY, [
        { label: 'Couper', kbd: 'Ctrl+X', run: () => document.execCommand('cut') },
        { label: 'Copier', kbd: 'Ctrl+C', run: () => document.execCommand('copy') },
        { label: 'Coller', kbd: 'Ctrl+V', run: async () => { try { const t = await navigator.clipboard.readText(); document.execCommand('insertText', false, t); } catch { document.execCommand('paste'); } } },
        '---',
        { label: 'Mettre en gras', kbd: 'Ctrl+B', run: () => document.execCommand('bold') },
        { label: 'Mettre en indice (x₂)', kbd: 'Ctrl+,', run: () => document.execCommand('subscript') },
        { label: 'Mettre en exposant (x²)', kbd: 'Ctrl+.', run: () => document.execCommand('superscript') },
        { label: 'MAJUSCULES / minuscules', run: () => toggleSelectionCase() },
        '---',
        { label: 'Insérer checklist', run: () => insertChecklistRow() },
        { label: 'Insérer encadré', run: () => insertCalloutBlock() },
        { label: 'Insérer une image', run: () => triggerImagePicker('write') },
        { label: 'Tout sélectionner', kbd: 'Ctrl+A', run: () => document.execCommand('selectAll') }
      ]);
      return;
    }

    // 3. Inside ClydeSheet cell
    const cellEl = e.target.closest('#sheetTable td[data-ref]');
    if (cellEl) {
      const ref = cellEl.dataset.ref;
      selectedCell = ref;
      cellRefBadge.textContent = ref;
      const item = items.find(i => i.id === activeId);
      showContextMenu(e.clientX, e.clientY, [
        { label: `Copier ${ref}`, kbd: 'Ctrl+C', run: () => { navigator.clipboard?.writeText(cellEl.textContent); showToast('Cellule copiée'); } },
        { label: 'Coller', kbd: 'Ctrl+V', run: async () => { if (!item) return; const t = await navigator.clipboard.readText(); item.cells[ref] = t; scheduleSave(); renderSheetGrid(item); } },
        '---',
        { label: 'Gras / Normal', run: () => toggleSheetBold(ref) },
        { label: 'Insérer =SUM auto', run: () => autoSumColumn(ref) },
        { label: 'Insérer une image ici', run: () => triggerImagePicker('sheet') },
        '---',
        { label: 'Effacer la cellule', danger: true, run: () => { if (!item) return; delete item.cells[ref]; if (item.images) delete item.images[ref]; scheduleSave(); renderSheetGrid(item); } }
      ]);
      return;
    }

    // 4. Inside ClydeSlide
    if (e.target.closest('#slideCanvas') || e.target.closest('#slideThumbs')) {
      showContextMenu(e.clientX, e.clientY, [
        { label: 'Nouvelle diapositive', run: () => document.getElementById('btnAddSlide').click() },
        { label: 'Dupliquer cette diapo', run: () => document.getElementById('btnDupSlide').click() },
        { label: 'Insérer une image', run: () => triggerImagePicker('slide') },
        { label: 'Présenter plein écran', run: () => document.getElementById('btnPresent').click() },
        '---',
        { label: 'Supprimer la diapo', danger: true, run: () => document.getElementById('btnDelSlide').click() }
      ]);
      return;
    }

    // 5. General fallback context menu
    showContextMenu(e.clientX, e.clientY, [
      { label: 'Palette rapide (Spotlight)', kbd: 'Ctrl+K', run: openSpotlight },
      { label: 'Nouveau ClydeWrite', run: () => createItem('write') },
      { label: 'Nouveau ClydeSheet', run: () => createItem('sheet') },
      { label: 'Nouveau ClydeSlide', run: () => createItem('slide') },
      '---',
      { label: 'Ouvrir un fichier', kbd: 'Ctrl+O', run: () => postNative({ action: 'openFile' }) }
    ]);
  });

  function duplicateItem(id) {
    const orig = items.find(i => i.id === id);
    if (!orig) return;
    const copy = JSON.parse(JSON.stringify(orig));
    copy.id = `${orig.type[0]}_${Date.now()}`;
    copy.title = orig.title + ' (copie)';
    copy.updatedAt = Date.now();
    items.unshift(copy);
    persistNow();
    renderHub();
    showToast('Document dupliqué');
  }

  // --- Rename Modal ---
  const renameModal = document.getElementById('renameModal');
  const renameInput = document.getElementById('renameInput');
  function openRenameModal(id) {
    const it = items.find(i => i.id === id);
    if (!it) return;
    pendingRenameId = id;
    renameInput.value = it.title;
    renameModal.classList.add('open');
    renameInput.focus();
    renameInput.select();
  }
  document.getElementById('btnRenameCancel').addEventListener('click', () => renameModal.classList.remove('open'));
  document.getElementById('btnRenameConfirm').addEventListener('click', () => {
    const it = items.find(i => i.id === pendingRenameId);
    if (it && renameInput.value.trim()) {
      it.title = renameInput.value.trim();
      it.updatedAt = Date.now();
      persistNow();
      renderHub();
      showToast('Document renommé');
    }
    renameModal.classList.remove('open');
  });

  // --- CLYDEWRITE ---
  const writeEditor = document.getElementById('writeEditor');
  const writeTitle = document.getElementById('writeTitle');
  const writeSavePill = document.getElementById('writeSavePill');
  const findBar = document.getElementById('findBar');
  const symbolPopover = document.getElementById('symbolPopover');
  const slashMenu = document.getElementById('slashMenu');
  const imgFloatBar = document.getElementById('imgFloatBar');

  const SYMBOLS = ['₀','₁','₂','₃','₄','₅','₆','₇','₈','₉','⁰','¹','²','³','⁴','⁵','α','β','γ','δ','π','Σ','√','∫','∞','≈','≠','≤','≥','→','±','°'];
  const symbolGrid = document.getElementById('symbolGrid');
  SYMBOLS.forEach(sym => {
    const b = document.createElement('button');
    b.className = 'sym-btn tactile';
    b.textContent = sym;
    b.addEventListener('click', () => {
      writeEditor.focus();
      document.execCommand('insertText', false, sym);
      symbolPopover.classList.remove('open');
      playSound('script');
    });
    symbolGrid.appendChild(b);
  });

  document.getElementById('btnSymbols').addEventListener('click', (e) => {
    e.stopPropagation();
    symbolPopover.classList.toggle('open');
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#symbolPopover') && !e.target.closest('#btnSymbols')) symbolPopover.classList.remove('open');
    if (!e.target.closest('#slashMenu')) slashMenu.classList.remove('open');
  });

  // --- Word-Grouped Undo / Redo Stack for ClydeWrite ---
  let undoStack = [];
  let redoStack = [];
  let undoPauseTimer = null;

  function resetHistory(initialHtml) {
    undoStack = [initialHtml];
    redoStack = [];
  }

  function pushHistorySnapshot(force = false) {
    const html = writeEditor.innerHTML;
    if (undoStack.length && undoStack[undoStack.length - 1] === html) return;
    if (!force && undoStack.length) {
      clearTimeout(undoPauseTimer);
      undoPauseTimer = setTimeout(() => {
        const cur = writeEditor.innerHTML;
        if (undoStack[undoStack.length - 1] !== cur) {
          undoStack.push(cur);
          if (undoStack.length > 80) undoStack.shift();
          redoStack = [];
        }
      }, 650);
      return;
    }
    clearTimeout(undoPauseTimer);
    undoStack.push(html);
    if (undoStack.length > 80) undoStack.shift();
    redoStack = [];
  }

  function performUndo() {
    clearTimeout(undoPauseTimer);
    const cur = writeEditor.innerHTML;
    if (undoStack.length && undoStack[undoStack.length - 1] !== cur) {
      undoStack.push(cur);
    }
    if (undoStack.length <= 1) return;
    const popped = undoStack.pop();
    redoStack.push(popped);
    const prev = undoStack[undoStack.length - 1];
    writeEditor.innerHTML = prev;
    placeCaretAtEnd(writeEditor);
    syncWriteAfterHistory();
    playSound('tap');
  }

  function performRedo() {
    if (!redoStack.length) return;
    const next = redoStack.pop();
    undoStack.push(next);
    writeEditor.innerHTML = next;
    placeCaretAtEnd(writeEditor);
    syncWriteAfterHistory();
    playSound('tap');
  }

  function placeCaretAtEnd(el) {
    el.focus();
    const r = document.createRange();
    r.selectNodeContents(el);
    r.collapse(false);
    const s = window.getSelection();
    s.removeAllRanges();
    s.addRange(r);
  }

  function syncWriteAfterHistory() {
    updateWriteMetrics();
    const item = items.find(i => i.id === activeId);
    if (item) {
      item.content = writeEditor.innerHTML;
      item.updatedAt = Date.now();
      scheduleSave(() => { writeSavePill.textContent = 'Enregistré'; });
    }
  }

  function openWrite(item) {
    writeTitle.value = item.title;
    writeEditor.innerHTML = sanitizeHtml(item.content || '<p></p>');
    resetHistory(writeEditor.innerHTML);
    applyPageConfig(item.pageConfig);
    updateWriteMetrics();
    switchView('write');
  }

  writeTitle.addEventListener('input', () => {
    const item = items.find(i => i.id === activeId);
    if (!item) return;
    item.title = writeTitle.value.trim() || 'Document sans titre';
    item.updatedAt = Date.now();
    postNative({ action: 'setTitle', title: `${item.title} — ClydeSuite` });
    writeSavePill.textContent = 'Enregistrement...';
    scheduleSave(() => { writeSavePill.textContent = 'Enregistré'; });
  });

  // Paste handler: supports pasted screenshots/images AND sanitized HTML
  writeEditor.addEventListener('paste', (e) => {
    const imgItem = [...(e.clipboardData?.items || [])].find(it => it.type.startsWith('image/'));
    if (imgItem) {
      e.preventDefault();
      insertImageIntoTarget(imgItem.getAsFile(), 'write');
      return;
    }
    const html = e.clipboardData?.getData('text/html');
    if (html) {
      e.preventDefault();
      document.execCommand('insertHTML', false, sanitizeHtml(html));
    }
  });

  // Click handler for interactive checklists & image floating bar
  writeEditor.addEventListener('click', (e) => {
    if (e.target.classList.contains('clyde-check-box')) {
      const row = e.target.closest('.clyde-check-row');
      if (row) {
        row.classList.toggle('done');
        e.target.textContent = row.classList.contains('done') ? '✓' : '';
        playSound('script');
        writeEditor.dispatchEvent(new Event('input'));
      }
      return;
    }

    if (e.target.classList.contains('clyde-img')) {
      selectWriteImage(e.target);
    } else {
      hideImgFloatBar();
    }
  });

  function selectWriteImage(img) {
    document.querySelectorAll('.clyde-img.selected-img').forEach(x => x.classList.remove('selected-img'));
    selectedWriteImg = img;
    img.classList.add('selected-img');
    const r = img.getBoundingClientRect();
    imgFloatBar.style.left = Math.max(16, r.left + r.width / 2 - 110) + 'px';
    imgFloatBar.style.top = Math.max(60, r.top - 42) + 'px';
    imgFloatBar.classList.add('open');
  }

  function hideImgFloatBar() {
    document.querySelectorAll('.clyde-img.selected-img').forEach(x => x.classList.remove('selected-img'));
    selectedWriteImg = null;
    imgFloatBar.classList.remove('open');
  }

  imgFloatBar.querySelectorAll('[data-imgw]').forEach(btn => {
    btn.addEventListener('click', () => {
      if (!selectedWriteImg) return;
      selectedWriteImg.style.width = btn.dataset.imgw;
      writeEditor.dispatchEvent(new Event('input'));
    });
  });

  document.getElementById('btnImgDelete').addEventListener('click', () => {
    if (!selectedWriteImg) return;
    selectedWriteImg.remove();
    hideImgFloatBar();
    writeEditor.dispatchEvent(new Event('input'));
  });

  // --- Drag & Drop Images across Write, Sheet & Slide ---
  function wireDropZone(viewEl, overlayEl, onDropFiles) {
    let depth = 0;
    viewEl.addEventListener('dragenter', (e) => {
      if (e.dataTransfer?.types?.includes('Files')) {
        e.preventDefault();
        depth++;
        overlayEl.classList.add('active');
      }
    });
    viewEl.addEventListener('dragover', (e) => {
      if (e.dataTransfer?.types?.includes('Files')) e.preventDefault();
    });
    viewEl.addEventListener('dragleave', () => {
      depth = Math.max(0, depth - 1);
      if (depth === 0) overlayEl.classList.remove('active');
    });
    viewEl.addEventListener('drop', (e) => {
      depth = 0;
      overlayEl.classList.remove('active');
      const files = [...(e.dataTransfer?.files || [])].filter(f => f.type.startsWith('image/'));
      if (files.length) {
        e.preventDefault();
        onDropFiles(files, e);
      }
    });
  }

  wireDropZone(document.getElementById('view-write'), document.getElementById('writeDropOverlay'), (files) => {
    files.forEach(f => insertImageIntoTarget(f, 'write'));
  });
  wireDropZone(document.getElementById('view-sheet'), document.getElementById('sheetDropOverlay'), (files, e) => {
    const td = e.target.closest('td[data-ref]');
    insertImageIntoTarget(files[0], 'sheet', td ? td.dataset.ref : selectedCell);
  });
  wireDropZone(document.getElementById('view-slide'), document.getElementById('slideDropOverlay'), (files) => {
    insertImageIntoTarget(files[0], 'slide');
  });

  // --- Modern Blocks & Slash (/) Menu ---
  function insertChecklistRow() {
    writeEditor.focus();
    document.execCommand('insertHTML', false, '<div class="clyde-check-row"><span class="clyde-check-box" contenteditable="false"></span><span class="clyde-check-text">Tâche à faire</span></div><p><br></p>');
    writeEditor.dispatchEvent(new Event('input'));
  }

  function insertCalloutBlock() {
    writeEditor.focus();
    document.execCommand('insertHTML', false, '<div class="clyde-callout"><strong>Note :</strong> Point important à retenir.</div><p><br></p>');
    writeEditor.dispatchEvent(new Event('input'));
  }

  const SLASH_COMMANDS = [
    { label: 'Titre 1', hint: 'H1', run: () => document.execCommand('formatBlock', false, '<H1>') },
    { label: 'Titre 2', hint: 'H2', run: () => document.execCommand('formatBlock', false, '<H2>') },
    { label: 'Titre ASCII', hint: '███', run: () => openAsciiModal() },
    { label: 'Checklist interactive', hint: '☑', run: insertChecklistRow },
    { label: 'Encadré Terracotta', hint: 'Note', run: insertCalloutBlock },
    { label: 'Tableau', hint: '2×2', run: () => document.getElementById('btnWriteTable').click() },
    { label: 'Insérer une image', hint: '🖼', run: () => triggerImagePicker('write') },
    { label: 'Bloc de code', hint: 'Code', run: () => document.execCommand('formatBlock', false, '<PRE>') },
    { label: 'Date du jour', hint: 'Aujourd’hui', run: () => document.execCommand('insertText', false, new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })) },
    { label: 'Séparateur', hint: '—', run: () => document.execCommand('insertHorizontalRule', false, null) }
  ];

  function checkSlashTrigger() {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || !sel.isCollapsed) return;
    const range = sel.getRangeAt(0);
    const node = range.startContainer;
    if (node.nodeType !== Node.TEXT_NODE) { slashMenu.classList.remove('open'); return; }
    const before = node.textContent.slice(0, range.startOffset);
    if (before === '/' || /\s\/$/.test(before)) {
      const rect = range.getBoundingClientRect();
      slashMenu.innerHTML = '';
      SLASH_COMMANDS.forEach(cmd => {
        const btn = document.createElement('button');
        btn.className = 'slash-item tactile';
        btn.innerHTML = `<span>${escapeHtml(cmd.label)}</span><span class="slash-hint">${escapeHtml(cmd.hint)}</span>`;
        btn.addEventListener('click', () => {
          slashMenu.classList.remove('open');
          // Remove trailing '/'
          const r = document.createRange();
          r.setStart(node, Math.max(0, range.startOffset - 1));
          r.setEnd(node, range.startOffset);
          r.deleteContents();
          cmd.run();
        });
        slashMenu.appendChild(btn);
      });
      slashMenu.style.left = Math.min(rect.left || 320, window.innerWidth - 260) + 'px';
      slashMenu.style.top = Math.min((rect.bottom || 220) + 6, window.innerHeight - 320) + 'px';
      slashMenu.classList.add('open');
    } else {
      slashMenu.classList.remove('open');
    }
  }

  writeEditor.addEventListener('input', (e) => {
    handleSmartScripts(writeEditor);
    checkSlashTrigger();
    updateWriteMetrics();
    const isWordBoundary = e.inputType === 'insertParagraph' || e.inputType === 'insertFromPaste' ||
      (e.data && /[\s.,;!?\n]/.test(e.data));
    pushHistorySnapshot(!!isWordBoundary);
    const item = items.find(i => i.id === activeId);
    if (!item) return;
    item.content = writeEditor.innerHTML;
    item.updatedAt = Date.now();
    writeSavePill.textContent = 'Modifications...';
    scheduleSave(() => { writeSavePill.textContent = 'Enregistré'; });
  });

  function handleSmartScripts(targetEl) {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || !sel.isCollapsed) return;
    const range = sel.getRangeAt(0);
    const node = range.startContainer;
    if (node.nodeType !== Node.TEXT_NODE || !targetEl.contains(node)) return;
    if (node.parentElement && (node.parentElement.closest('sub') || node.parentElement.closest('sup'))) return;

    const before = node.textContent.slice(0, range.startOffset);
    const braced = before.match(/([_^])\{([^}]+)\}$/);
    if (braced) {
      replaceScript(node, range.startOffset - braced[0].length, range.startOffset, braced[1] === '_' ? 'sub' : 'sup', braced[2], '');
      playSound('script');
      return;
    }
    const chem = before.match(/([_^])(\d+)([A-Za-z])$/);
    if (chem) {
      replaceScript(node, range.startOffset - chem[0].length, range.startOffset, chem[1] === '_' ? 'sub' : 'sup', chem[2], chem[3]);
      playSound('script');
      return;
    }
    const simple = before.match(/([_^])([A-Za-z0-9+\-]+)([\s.,;!?)])$/);
    if (simple) {
      replaceScript(node, range.startOffset - simple[0].length, range.startOffset, simple[1] === '_' ? 'sub' : 'sup', simple[2], simple[3]);
      playSound('script');
    }
  }

  function replaceScript(textNode, start, end, tag, inner, trailing) {
    const full = textNode.textContent;
    const frag = document.createDocumentFragment();
    if (start > 0) frag.appendChild(document.createTextNode(full.slice(0, start)));
    const el = document.createElement(tag);
    el.textContent = inner;
    frag.appendChild(el);
    const after = document.createTextNode((trailing || '\u200B') + full.slice(end));
    frag.appendChild(after);
    textNode.parentNode.replaceChild(frag, textNode);
    const sel = window.getSelection();
    const r = document.createRange();
    r.setStart(after, trailing ? trailing.length : 1);
    r.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r);
  }

  function updateWriteMetrics() {
    const txt = (writeEditor.innerText || '').trim();
    const words = txt ? txt.split(/\s+/).length : 0;
    const chars = txt.replace(/\s+/g, '').length;
    document.getElementById('wordCount').textContent = words;
    document.getElementById('charCount').textContent = chars;
    document.getElementById('readTime').textContent = words === 0 ? '0 min' : `${Math.max(1, Math.ceil(words / 220))} min`;
  }

  document.querySelectorAll('#view-write .tb-btn[data-cmd]').forEach(b => {
    b.addEventListener('click', () => {
      const cmd = b.dataset.cmd;
      if (cmd === 'undo') { performUndo(); return; }
      if (cmd === 'redo') { performRedo(); return; }
      writeEditor.focus();
      document.execCommand(cmd, false, null);
      pushHistorySnapshot(true);
    });
  });
  document.getElementById('blockSelect').addEventListener('change', (e) => {
    writeEditor.focus();
    document.execCommand('formatBlock', false, `<${e.target.value}>`);
  });
  document.getElementById('btnWriteChecklist').addEventListener('click', insertChecklistRow);
  document.getElementById('btnWriteCallout').addEventListener('click', insertCalloutBlock);
  document.getElementById('btnWriteImage').addEventListener('click', () => triggerImagePicker('write'));
  document.getElementById('btnWriteHr').addEventListener('click', () => { writeEditor.focus(); document.execCommand('insertHorizontalRule', false, null); });
  document.getElementById('btnWriteTable').addEventListener('click', () => {
    writeEditor.focus();
    document.execCommand('insertHTML', false, '<table><thead><tr><th>Colonne 1</th><th>Colonne 2</th></tr></thead><tbody><tr><td>Texte</td><td>Texte</td></tr></tbody></table><p><br></p>');
  });

  document.getElementById('writeZoom').addEventListener('input', (e) => {
    const z = e.target.value;
    document.getElementById('zoomLabel').textContent = `${z}%`;
    writeEditor.style.transform = `scale(${z / 100})`;
  });

  document.getElementById('btnWriteTheme').addEventListener('click', () => {
    document.body.classList.toggle('paper-light');
    showToast(document.body.classList.contains('paper-light') ? 'Papier clair activé' : 'Papier sombre activé');
  });
  document.getElementById('btnToggleFocus').addEventListener('click', () => {
    document.getElementById('sidebar').classList.toggle('collapsed');
  });

  function htmlToMarkdown(root) {
    const walk = (node) => {
      if (node.nodeType === Node.TEXT_NODE) return node.textContent;
      if (node.nodeType !== Node.ELEMENT_NODE) return '';
      const inner = [...node.childNodes].map(walk).join('');
      const tag = node.tagName;
      if (tag === 'H1') return `# ${inner}\n\n`;
      if (tag === 'H2') return `## ${inner}\n\n`;
      if (tag === 'H3') return `### ${inner}\n\n`;
      if (tag === 'P') return `${inner}\n\n`;
      if (tag === 'STRONG' || tag === 'B') return `**${inner}**`;
      if (tag === 'EM' || tag === 'I') return `*${inner}*`;
      if (tag === 'CODE') return `\`${inner}\``;
      if (tag === 'SUB') return `_{${inner}}`;
      if (tag === 'SUP') return `^{${inner}}`;
      if (tag === 'LI') return `- ${inner}\n`;
      if (tag === 'UL' || tag === 'OL') return `${inner}\n`;
      if (tag === 'BLOCKQUOTE') return `> ${inner}\n\n`;
      if (tag === 'HR') return `---\n\n`;
      return inner;
    };
    return walk(root).trim();
  }

  const exportPopover = document.getElementById('exportPopover');
  document.getElementById('btnWriteExport').addEventListener('click', (e) => {
    e.stopPropagation();
    exportPopover.classList.toggle('open');
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#exportPopover') && !e.target.closest('#btnWriteExport')) exportPopover.classList.remove('open');
  });

  document.getElementById('expClyde').addEventListener('click', () => {
    exportPopover.classList.remove('open');
    postNative({ action: 'saveFile', name: writeTitle.value, content: writeEditor.innerHTML, ext: '.clyde' });
  });
  document.getElementById('expHtml').addEventListener('click', () => {
    exportPopover.classList.remove('open');
    const standalone = `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><title>${escapeHtml(writeTitle.value)}</title><style>body{font-family:system-ui,sans-serif;max-width:800px;margin:40px auto;line-height:1.7;color:#1c1c1a;padding:0 20px}sub,sup{font-size:.74em}</style></head><body>${writeEditor.innerHTML}</body></html>`;
    postNative({ action: 'saveFile', name: writeTitle.value, content: standalone, ext: '.html' });
  });
  document.getElementById('expMd').addEventListener('click', () => {
    exportPopover.classList.remove('open');
    postNative({ action: 'saveFile', name: writeTitle.value, content: htmlToMarkdown(writeEditor), ext: '.md' });
  });
  document.getElementById('expTxt').addEventListener('click', () => {
    exportPopover.classList.remove('open');
    postNative({ action: 'saveFile', name: writeTitle.value, content: writeEditor.innerText || '', ext: '.txt' });
  });

  document.getElementById('btnWritePdf').addEventListener('click', () => {
    const item = items.find(i => i.id === activeId);
    const pg = item?.pageConfig || { orient: 'portrait', mTop: 20, mBottom: 20, mLeft: 22, mRight: 22 };
    postNative({
      action: 'exportPdf',
      name: writeTitle.value,
      orientation: pg.orient,
      mTop: (pg.mTop ?? 20) / 25.4,
      mBottom: (pg.mBottom ?? 20) / 25.4,
      mLeft: (pg.mLeft ?? 22) / 25.4,
      mRight: (pg.mRight ?? 22) / 25.4
    });
  });
  document.getElementById('btnWriteLock').addEventListener('click', () => openLockModal('encrypt', null, 'Chiffrer le document (AES-256-GCM)'));

  function toggleSelectionCase() {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) return;
    const t = sel.toString();
    document.execCommand('insertText', false, t === t.toUpperCase() ? t.toLowerCase() : t.toUpperCase());
  }

  // --- Essential Typography, Colors & Link Controls ---
  document.getElementById('fontFamilySelect').addEventListener('change', (e) => {
    writeEditor.focus();
    document.execCommand('fontName', false, e.target.value);
  });
  document.getElementById('fontSizeSelect').addEventListener('change', (e) => {
    writeEditor.focus();
    document.execCommand('fontSize', false, e.target.value);
  });
  document.getElementById('lineHeightSelect').addEventListener('change', (e) => {
    writeEditor.style.lineHeight = e.target.value;
    showToast(`Interligne ${e.target.value}×`);
  });
  document.getElementById('btnWriteLink').addEventListener('click', () => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) { showToast('Sélectionnez d’abord du texte pour ajouter un lien'); return; }
    document.execCommand('createLink', false, 'https://');
    showToast('Lien inséré');
  });

  const colorPopover = document.getElementById('colorPopover');
  const swatchGrid = document.getElementById('swatchGrid');
  const customColorInput = document.getElementById('customColorInput');
  let colorMode = 'foreColor';
  const TEXT_SWATCHES = ['#f2f0eb','#7c6bff','#d97757','#60a5fa','#4ade80','#facc15','#f87171','#c084fc','#a19f98','#1c1c1a','#2563eb','#16a34a'];
  const HL_SWATCHES = ['transparent','rgba(124,107,255,0.32)','rgba(250,204,21,0.32)','rgba(74,222,128,0.28)','rgba(96,165,250,0.30)','rgba(217,119,87,0.32)'];

  function openColorPopover(mode, title) {
    colorMode = mode;
    document.getElementById('colorPopoverTitle').textContent = title;
    swatchGrid.innerHTML = '';
    const list = mode === 'foreColor' ? TEXT_SWATCHES : HL_SWATCHES;
    list.forEach(c => {
      const btn = document.createElement('button');
      btn.className = 'swatch-btn';
      btn.style.background = c === 'transparent' ? 'linear-gradient(135deg,#242421 45%,#f87171 50%,#242421 55%)' : c;
      btn.addEventListener('click', () => {
        writeEditor.focus();
        document.execCommand(colorMode, false, c);
        colorPopover.classList.remove('open');
        writeEditor.dispatchEvent(new Event('input'));
      });
      swatchGrid.appendChild(btn);
    });
    colorPopover.classList.toggle('open');
  }

  customColorInput?.addEventListener('input', (e) => {
    writeEditor.focus();
    document.execCommand(colorMode, false, e.target.value);
    writeEditor.dispatchEvent(new Event('input'));
  });

  document.getElementById('btnTextColor').addEventListener('click', (e) => { e.stopPropagation(); openColorPopover('foreColor', 'Couleur du texte'); });
  document.getElementById('btnHighlightColor').addEventListener('click', (e) => { e.stopPropagation(); openColorPopover('hiliteColor', 'Couleur de surlignage'); });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#colorPopover') && !e.target.closest('#btnTextColor') && !e.target.closest('#btnHighlightColor')) {
      colorPopover.classList.remove('open');
    }
  });

  // --- Page Setup (Format, Orientation, 4 Custom mm Margins) ---
  const pageSetupModal = document.getElementById('pageSetupModal');
  function applyPageConfig(cfg) {
    const c = cfg || { fmt: 'a4', orient: 'portrait', mTop: 20, mBottom: 20, mLeft: 22, mRight: 22 };
    writeEditor.classList.remove('fmt-a4','fmt-letter','fmt-wide','orient-landscape');
    writeEditor.classList.add(`fmt-${c.fmt || 'a4'}`);
    if (c.orient === 'landscape') writeEditor.classList.add('orient-landscape');
    writeEditor.style.padding = `${c.mTop ?? 20}mm ${c.mRight ?? 22}mm ${c.mBottom ?? 20}mm ${c.mLeft ?? 22}mm`;
  }
  document.querySelectorAll('[data-mpreset]').forEach(btn => {
    btn.addEventListener('click', () => {
      const v = btn.dataset.mpreset;
      document.getElementById('pgMTop').value = v;
      document.getElementById('pgMBottom').value = v;
      document.getElementById('pgMLeft').value = v;
      document.getElementById('pgMRight').value = v;
    });
  });
  document.getElementById('btnPageSetup').addEventListener('click', () => {
    const item = items.find(i => i.id === activeId);
    const c = item?.pageConfig || { fmt: 'a4', orient: 'portrait', mTop: 20, mBottom: 20, mLeft: 22, mRight: 22 };
    document.getElementById('pgFormat').value = c.fmt || 'a4';
    document.getElementById('pgOrient').value = c.orient || 'portrait';
    document.getElementById('pgMTop').value = c.mTop ?? 20;
    document.getElementById('pgMBottom').value = c.mBottom ?? 20;
    document.getElementById('pgMLeft').value = c.mLeft ?? 22;
    document.getElementById('pgMRight').value = c.mRight ?? 22;
    pageSetupModal.classList.add('open');
  });
  document.getElementById('btnPageCancel').addEventListener('click', () => pageSetupModal.classList.remove('open'));
  document.getElementById('btnPageApply').addEventListener('click', () => {
    const clampM = (id) => Math.min(60, Math.max(5, parseInt(document.getElementById(id).value, 10) || 20));
    const cfg = {
      fmt: document.getElementById('pgFormat').value,
      orient: document.getElementById('pgOrient').value,
      mTop: clampM('pgMTop'),
      mBottom: clampM('pgMBottom'),
      mLeft: clampM('pgMLeft'),
      mRight: clampM('pgMRight')
    };
    const item = items.find(i => i.id === activeId);
    if (item) { item.pageConfig = cfg; scheduleSave(); }
    applyPageConfig(cfg);
    pageSetupModal.classList.remove('open');
    showToast(`Page : ${cfg.fmt.toUpperCase()} • ${cfg.mTop}/${cfg.mLeft} mm`);
  });

  // --- Built-in Block ASCII Title Generator ---
  const ASCII_FONT = {
    A:[' ▄▀▄ ','█   █','█████','█   █','█   █'], B:['████ ','█   █','████ ','█   █','████ '],
    C:[' ████','█    ','█    ','█    ',' ████'], D:['████ ','█   █','█   █','█   █','████ '],
    E:['█████','█    ','████ ','█    ','█████'], F:['█████','█    ','████ ','█    ','█    '],
    G:[' ████','█    ','█  ██','█   █',' ████'], H:['█   █','█   █','█████','█   █','█   █'],
    I:['███',' █ ',' █ ',' █ ','███'], J:['  ███','    █','    █','█   █',' ███ '],
    K:['█  ▄▀','█▄▀  ','██   ','█ ▀▄ ','█   █'], L:['█    ','█    ','█    ','█    ','█████'],
    M:['█▄ ▄█','█ █ █','█   █','█   █','█   █'], N:['█▄  █','█ █ █','█  ██','█   █','█   █'],
    O:[' ███ ','█   █','█   █','█   █',' ███ '], P:['████ ','█   █','████ ','█    ','█    '],
    Q:[' ███ ','█   █','█   █','█  ▀▄',' ███▀'], R:['████ ','█   █','████ ','█ ▀▄ ','█   █'],
    S:[' ████','█    ',' ███ ','    █','████ '], T:['█████','  █  ','  █  ','  █  ','  █  '],
    U:['█   █','█   █','█   █','█   █',' ███ '], V:['█   █','█   █','█   █',' ▀▄▀ ','  ▀  '],
    W:['█   █','█   █','█ █ █','██ ██','█   █'], X:['█   █',' ▀▄▀ ','  █  ',' ▄▀▄ ','█   █'],
    Y:['█   █',' ▀▄▀ ','  █  ','  █  ','  █  '], Z:['█████','   ▄▀','  █  ','▄▀   ','█████'],
    '0':[' ███ ','█  ██','█ █ █','██  █',' ███ '], '1':[' ▄█ ','  █ ','  █ ','  █ ',' ███'],
    '2':['████ ','    █',' ███ ','█    ','█████'], '3':['████ ','    █',' ███ ','    █','████ '],
    '4':['█  █ ','█  █ ','█████','   █ ','   █ '], '5':['█████','█    ','████ ','    █','████ '],
    '6':[' ████','█    ','████ ','█   █',' ████'], '7':['█████','   ▄▀','  █  ',' █   ','█    '],
    '8':[' ███ ','█   █',' ███ ','█   █',' ███ '], '9':[' ████','█   █',' ████','    █','████ '],
    ' ':['  ','  ','  ','  ','  '], '-':['     ','     ','█████','     ','     '],
    '!':['█','█','█',' ','█']
  };
  function renderAsciiArt(txt) {
    const clean = (txt || 'CLYDE').toUpperCase();
    const lines = ['', '', '', '', ''];
    for (const ch of clean) {
      const g = ASCII_FONT[ch] || ASCII_FONT[' '];
      for (let r = 0; r < 5; r++) lines[r] += g[r] + ' ';
    }
    return lines.join('\n');
  }
  const asciiModal = document.getElementById('asciiModal');
  const asciiTextInput = document.getElementById('asciiTextInput');
  const asciiPreview = document.getElementById('asciiPreview');
  const asciiColorInput = document.getElementById('asciiColorInput');
  function openAsciiModal() {
    asciiTextInput.value = 'CLYDE SUITE';
    asciiPreview.textContent = renderAsciiArt(asciiTextInput.value);
    asciiPreview.style.color = asciiColorInput.value;
    asciiModal.classList.add('open');
    asciiTextInput.focus();
    asciiTextInput.select();
  }
  asciiTextInput.addEventListener('input', () => { asciiPreview.textContent = renderAsciiArt(asciiTextInput.value); });
  asciiColorInput.addEventListener('input', () => { asciiPreview.style.color = asciiColorInput.value; });
  document.getElementById('btnAsciiTitle').addEventListener('click', openAsciiModal);
  document.getElementById('btnAsciiCancel').addEventListener('click', () => asciiModal.classList.remove('open'));
  document.getElementById('btnAsciiInsert').addEventListener('click', () => {
    const art = renderAsciiArt(asciiTextInput.value);
    const col = asciiColorInput.value || '#7c6bff';
    asciiModal.classList.remove('open');
    writeEditor.focus();
    document.execCommand('insertHTML', false, `<pre class="clyde-ascii" style="color:${col};border-color:${col}55">${escapeHtml(art)}</pre><p><br></p>`);
    pushHistorySnapshot(true);
    writeEditor.dispatchEvent(new Event('input'));
    playSound('script');
  });

  // Find & Replace
  document.getElementById('btnWriteFind').addEventListener('click', () => {
    findBar.classList.toggle('hidden');
    if (!findBar.classList.contains('hidden')) document.getElementById('findInput').focus();
  });
  document.getElementById('btnCloseFind').addEventListener('click', () => findBar.classList.add('hidden'));
  document.getElementById('btnFindNext').addEventListener('click', () => { const q = document.getElementById('findInput').value; if (q) window.find(q, false, false, true); });
  document.getElementById('btnReplaceOne').addEventListener('click', () => {
    const q = document.getElementById('findInput').value, r = document.getElementById('replaceInput').value;
    const sel = window.getSelection();
    if (sel && sel.toString() === q) document.execCommand('insertText', false, r);
    else if (q) window.find(q, false, false, true);
  });
  document.getElementById('btnReplaceAll').addEventListener('click', () => {
    const q = document.getElementById('findInput').value, r = document.getElementById('replaceInput').value;
    if (!q) return;
    const walker = document.createTreeWalker(writeEditor, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach(n => { n.textContent = n.textContent.split(q).join(r); });
    writeEditor.dispatchEvent(new Event('input'));
  });

  // --- CLYDESHEET ---
  const sheetTable = document.getElementById('sheetTable');
  const sheetTitle = document.getElementById('sheetTitle');
  const formulaInput = document.getElementById('formulaInput');
  const cellRefBadge = document.getElementById('cellRefBadge');
  let selectedCell = 'A1';

  function openSheet(item) {
    sheetTitle.value = item.title;
    renderSheetGrid(item);
    switchView('sheet');
  }

  sheetTitle.addEventListener('input', () => {
    const item = items.find(i => i.id === activeId);
    if (item) { item.title = sheetTitle.value.trim() || 'Feuille'; item.updatedAt = Date.now(); scheduleSave(); }
  });

  function getRangeValues(startRef, endRef, cells, visited) {
    const c1 = startRef.charCodeAt(0) - 65, r1 = parseInt(startRef.slice(1), 10);
    const c2 = endRef.charCodeAt(0) - 65, r2 = parseInt(endRef.slice(1), 10);
    const vals = [];
    for (let r = Math.min(r1, r2); r <= Math.max(r1, r2); r++) {
      for (let c = Math.min(c1, c2); c <= Math.max(c1, c2); c++) {
        const ref = String.fromCharCode(65 + c) + r;
        const v = parseFloat(resolveCell(ref, cells, visited));
        if (!isNaN(v)) vals.push(v);
      }
    }
    return vals;
  }

  function evalMathExpr(expr, cells, visited) {
    let pos = 0;
    const s = expr.replace(/\s+/g, '');
    function parseExpr() {
      let left = parseTerm();
      while (pos < s.length && (s[pos] === '+' || s[pos] === '-')) {
        const op = s[pos++];
        const right = parseTerm();
        left = op === '+' ? left + right : left - right;
      }
      return left;
    }
    function parseTerm() {
      let left = parseFactor();
      while (pos < s.length && (s[pos] === '*' || s[pos] === '/')) {
        const op = s[pos++];
        const right = parseFactor();
        left = op === '*' ? left * right : (right === 0 ? NaN : left / right);
      }
      return left;
    }
    function parseFactor() {
      if (s[pos] === '-') { pos++; return -parseFactor(); }
      if (s[pos] === '(') { pos++; const v = parseExpr(); if (s[pos] === ')') pos++; return v; }
      const fnMatch = s.slice(pos).match(/^(SUM|AVG|MOYENNE|MIN|MAX|COUNT)\(([A-Z]+\d+):([A-Z]+\d+)\)/i);
      if (fnMatch) {
        pos += fnMatch[0].length;
        const vals = getRangeValues(fnMatch[2].toUpperCase(), fnMatch[3].toUpperCase(), cells, visited);
        const fn = fnMatch[1].toUpperCase();
        if (!vals.length) return 0;
        if (fn === 'SUM') return vals.reduce((a, b) => a + b, 0);
        if (fn === 'AVG' || fn === 'MOYENNE') return vals.reduce((a, b) => a + b, 0) / vals.length;
        if (fn === 'MIN') return Math.min(...vals);
        if (fn === 'MAX') return Math.max(...vals);
        if (fn === 'COUNT') return vals.length;
      }
      const cellMatch = s.slice(pos).match(/^[A-L]\d+/i);
      if (cellMatch) {
        pos += cellMatch[0].length;
        const val = parseFloat(resolveCell(cellMatch[0].toUpperCase(), cells, visited));
        return isNaN(val) ? 0 : val;
      }
      const numMatch = s.slice(pos).match(/^\d+(\.\d+)?/);
      if (numMatch) { pos += numMatch[0].length; return parseFloat(numMatch[0]); }
      return NaN;
    }
    const res = parseExpr();
    if (isNaN(res)) return '#ERR';
    return Number.isInteger(res) ? res : Number(res.toFixed(2));
  }

  function resolveCell(ref, cells, visited = new Set()) {
    const raw = cells[ref];
    if (!raw) return '';
    if (!raw.startsWith('=')) return raw;
    if (visited.has(ref)) return '#CYCLE';
    const nextVisited = new Set(visited);
    nextVisited.add(ref);
    return evalMathExpr(raw.slice(1), cells, nextVisited);
  }

  function renderSheetGrid(item) {
    const cols = 12, rows = item.rows || 24;
    const styles = item.styles || {};
    const imgs = item.images || {};
    let html = '<thead><tr><th class="sheet-row-hdr"></th>';
    for (let c = 0; c < cols; c++) html += `<th>${String.fromCharCode(65 + c)}</th>`;
    html += '</tr></thead><tbody>';
    for (let r = 1; r <= rows; r++) {
      html += `<tr><td class="sheet-row-hdr">${r}</td>`;
      for (let c = 0; c < cols; c++) {
        const ref = String.fromCharCode(65 + c) + r;
        const boldCls = styles[ref]?.includes('bold') ? ' cell-bold' : '';
        const selCls = ref === selectedCell ? ' selected' : '';
        if (imgs[ref]) {
          html += `<td data-ref="${ref}" class="${selCls}"><img class="sheet-cell-img" src="${imgs[ref]}" alt="" /></td>`;
        } else {
          let disp = resolveCell(ref, item.cells);
          if (disp !== '' && !isNaN(Number(disp))) {
            if (styles[ref]?.includes('euro')) disp = `${disp} €`;
            else if (styles[ref]?.includes('pct')) disp = `${disp} %`;
          }
          html += `<td data-ref="${ref}" contenteditable="true" class="${selCls}${boldCls}">${escapeHtml(disp)}</td>`;
        }
      }
      html += '</tr>';
    }
    html += '</tbody>';
    sheetTable.innerHTML = html;
  }

  // Event delegation on sheetTable (3 listeners total instead of 864!)
  sheetTable.addEventListener('focusin', (e) => {
    const td = e.target.closest('td[data-ref]');
    if (!td) return;
    const item = items.find(i => i.id === activeId);
    if (!item) return;
    selectedCell = td.dataset.ref;
    cellRefBadge.textContent = selectedCell;
    formulaInput.value = item.cells[selectedCell] || '';
    sheetTable.querySelector('td.selected')?.classList.remove('selected');
    td.classList.add('selected');
    if (item.cells[selectedCell]?.startsWith('=')) td.textContent = item.cells[selectedCell];
  });

  sheetTable.addEventListener('click', (e) => {
    const td = e.target.closest('td[data-ref]');
    if (!td) return;
    selectedCell = td.dataset.ref;
    cellRefBadge.textContent = selectedCell;
    sheetTable.querySelector('td.selected')?.classList.remove('selected');
    td.classList.add('selected');
  });

  sheetTable.addEventListener('focusout', (e) => {
    const td = e.target.closest('td[data-ref]');
    if (!td) return;
    const item = items.find(i => i.id === activeId);
    if (!item || item.images?.[td.dataset.ref]) return;
    const val = td.textContent.trim();
    const prev = item.cells[td.dataset.ref] || '';
    if (val === prev) return;
    if (val === '') delete item.cells[td.dataset.ref];
    else item.cells[td.dataset.ref] = val;
    item.updatedAt = Date.now();
    scheduleSave();
    renderSheetGrid(item);
  });

  function toggleSheetBold(ref) {
    const item = items.find(i => i.id === activeId);
    if (!item) return;
    if (!item.styles) item.styles = {};
    const cur = item.styles[ref] || '';
    item.styles[ref] = cur.includes('bold') ? cur.replace('bold', '').trim() : (cur + ' bold').trim();
    scheduleSave();
    renderSheetGrid(item);
  }

  function toggleSheetFmt(fmt) {
    const item = items.find(i => i.id === activeId);
    if (!item) return;
    if (!item.styles) item.styles = {};
    const cur = item.styles[selectedCell] || '';
    item.styles[selectedCell] = cur.includes(fmt) ? cur.replace(fmt, '').trim() : (cur.replace(/euro|pct/g, '') + ' ' + fmt).trim();
    scheduleSave();
    renderSheetGrid(item);
  }

  function autoSumColumn(ref) {
    const item = items.find(i => i.id === activeId);
    if (!item) return;
    const col = ref[0], row = parseInt(ref.slice(1), 10);
    if (row <= 1) return;
    item.cells[ref] = `=SUM(${col}1:${col}${row - 1})`;
    scheduleSave();
    renderSheetGrid(item);
    playSound('script');
  }

  document.getElementById('btnSheetBold').addEventListener('click', () => toggleSheetBold(selectedCell));
  document.getElementById('btnSheetEuro').addEventListener('click', () => toggleSheetFmt('euro'));
  document.getElementById('btnSheetPercent').addEventListener('click', () => toggleSheetFmt('pct'));
  document.getElementById('btnSheetAutoSum').addEventListener('click', () => autoSumColumn(selectedCell));
  document.getElementById('btnSheetImg').addEventListener('click', () => triggerImagePicker('sheet'));
  document.getElementById('btnSheetSort').addEventListener('click', () => {
    const item = items.find(i => i.id === activeId);
    if (!item) return;
    const col = selectedCell[0], rows = item.rows || 24;
    const vals = [];
    for (let r = 2; r <= rows; r++) if (item.cells[col + r]) vals.push(item.cells[col + r]);
    vals.sort((a, b) => a.localeCompare(b, 'fr', { numeric: true }));
    for (let r = 2; r <= rows; r++) delete item.cells[col + r];
    vals.forEach((v, i) => { item.cells[col + (i + 2)] = v; });
    scheduleSave();
    renderSheetGrid(item);
    showToast(`Colonne ${col} triée`);
  });

  formulaInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const item = items.find(i => i.id === activeId);
      if (!item) return;
      if (formulaInput.value.trim() === '') delete item.cells[selectedCell];
      else item.cells[selectedCell] = formulaInput.value;
      item.updatedAt = Date.now();
      scheduleSave();
      renderSheetGrid(item);
      playSound('script');
    }
  });

  document.getElementById('btnSheetAddRow').addEventListener('click', () => {
    const item = items.find(i => i.id === activeId);
    if (!item) return;
    item.rows = (item.rows || 24) + 5;
    scheduleSave();
    renderSheetGrid(item);
  });

  document.getElementById('btnSheetPdf').addEventListener('click', () => postNative({ action: 'exportPdf', name: sheetTitle.value }));
  document.getElementById('btnSheetCsv').addEventListener('click', () => {
    const item = items.find(i => i.id === activeId);
    if (!item) return;
    const rows = item.rows || 24;
    let csv = '';
    for (let r = 1; r <= rows; r++) {
      const row = [];
      for (let c = 0; c < 12; c++) {
        const ref = String.fromCharCode(65 + c) + r;
        row.push(`"${String(resolveCell(ref, item.cells)).replace(/"/g, '""')}"`);
      }
      csv += row.join(',') + '\n';
    }
    postNative({ action: 'saveFile', name: sheetTitle.value, content: csv, ext: '.csv' });
  });

  // --- CLYDESLIDE ---
  const slideTitle = document.getElementById('slideTitle');
  const slideThumbs = document.getElementById('slideThumbs');
  const slideCanvas = document.getElementById('slideCanvas');
  const slideTitleEdit = document.getElementById('slideTitleEdit');
  const slideBodyEdit = document.getElementById('slideBodyEdit');
  const slideImagePreview = document.getElementById('slideImagePreview');
  const slideThemeSelect = document.getElementById('slideThemeSelect');
  let activeSlideIdx = 0;

  function openSlide(item) {
    slideTitle.value = item.title;
    activeSlideIdx = 0;
    slideThemeSelect.value = item.theme || 'dark';
    applySlideTheme(item.theme || 'dark');
    renderSlides(item);
    switchView('slide');
  }

  function applySlideTheme(theme) {
    slideCanvas.classList.remove('theme-ivory', 'theme-midnight');
    if (theme === 'ivory') slideCanvas.classList.add('theme-ivory');
    if (theme === 'midnight') slideCanvas.classList.add('theme-midnight');
  }

  slideThemeSelect.addEventListener('change', () => {
    const item = items.find(i => i.id === activeId);
    if (!item) return;
    item.theme = slideThemeSelect.value;
    applySlideTheme(item.theme);
    scheduleSave();
  });

  slideTitle.addEventListener('input', () => {
    const item = items.find(i => i.id === activeId);
    if (item) { item.title = slideTitle.value.trim() || 'Présentation'; item.updatedAt = Date.now(); scheduleSave(); }
  });

  function renderSlides(item) {
    slideThumbs.innerHTML = '';
    item.slides.forEach((s, idx) => {
      const th = document.createElement('div');
      th.className = 'slide-thumb tactile' + (idx === activeSlideIdx ? ' active' : '');
      th.innerHTML = `<div style="font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${idx + 1}. ${escapeHtml(s.title)}</div><div style="font-size:9px;color:var(--text-muted)">Diapo ${idx + 1}</div>`;
      th.addEventListener('click', () => { activeSlideIdx = idx; renderSlides(item); });
      slideThumbs.appendChild(th);
    });
    const cur = item.slides[activeSlideIdx] || { title: '', body: '' };
    slideTitleEdit.textContent = cur.title;
    slideBodyEdit.textContent = cur.body;
    if (cur.image) {
      slideImagePreview.src = cur.image;
      slideImagePreview.style.display = 'block';
    } else {
      slideImagePreview.style.display = 'none';
    }
  }

  [slideTitleEdit, slideBodyEdit].forEach(el => {
    el.addEventListener('input', () => {
      const item = items.find(i => i.id === activeId);
      if (!item || !item.slides[activeSlideIdx]) return;
      item.slides[activeSlideIdx].title = slideTitleEdit.textContent;
      item.slides[activeSlideIdx].body = slideBodyEdit.textContent;
      item.updatedAt = Date.now();
      scheduleSave();
    });
  });

  document.getElementById('btnSlideImg').addEventListener('click', () => triggerImagePicker('slide'));
  document.getElementById('btnAddSlide').addEventListener('click', () => {
    const item = items.find(i => i.id === activeId);
    if (!item) return;
    item.slides.push({ title: 'Nouvelle diapositive', body: 'Contenu...' });
    activeSlideIdx = item.slides.length - 1;
    scheduleSave();
    renderSlides(item);
  });
  document.getElementById('btnDupSlide').addEventListener('click', () => {
    const item = items.find(i => i.id === activeId);
    if (!item) return;
    item.slides.splice(activeSlideIdx + 1, 0, { ...item.slides[activeSlideIdx] });
    activeSlideIdx++;
    scheduleSave();
    renderSlides(item);
  });
  document.getElementById('btnDelSlide').addEventListener('click', () => {
    const item = items.find(i => i.id === activeId);
    if (!item || item.slides.length <= 1) return;
    item.slides.splice(activeSlideIdx, 1);
    activeSlideIdx = Math.max(0, activeSlideIdx - 1);
    scheduleSave();
    renderSlides(item);
  });
  document.getElementById('btnPresent').addEventListener('click', () => { if (slideCanvas.requestFullscreen) slideCanvas.requestFullscreen(); });

  // --- Spotlight Command Palette (Ctrl+K) ---
  const spotlightModal = document.getElementById('spotlightModal');
  const spotlightInput = document.getElementById('spotlightInput');
  const spotlightList = document.getElementById('spotlightList');

  function openSpotlight() {
    spotlightModal.classList.add('open');
    spotlightInput.value = '';
    renderSpotlight('');
    spotlightInput.focus();
  }
  document.getElementById('btnSpotlight').addEventListener('click', openSpotlight);
  spotlightModal.addEventListener('click', (e) => { if (e.target === spotlightModal) spotlightModal.classList.remove('open'); });
  spotlightInput.addEventListener('input', () => renderSpotlight(spotlightInput.value));

  function renderSpotlight(query) {
    const q = query.trim().toLowerCase();
    const actions = [
      { label: 'Nouveau ClydeWrite', hint: 'Traitement de texte', run: () => createItem('write') },
      { label: 'Nouveau ClydeSheet', hint: 'Tableur', run: () => createItem('sheet') },
      { label: 'Nouveau ClydeSlide', hint: 'Présentation', run: () => createItem('slide') },
      { label: 'Ouvrir un fichier (.clyde / .clydelock / .csv)', hint: 'Ctrl+O', run: () => postNative({ action: 'openFile' }) },
      { label: 'Retour à l’Accueil Hub', hint: 'Hub', run: () => switchView('hub') },
      { label: soundEnabled ? 'Couper les micro-sons' : 'Activer les micro-sons', hint: 'Audio', run: () => swUiSound.click() },
      { label: 'Paramètres ClydeSuite', hint: '⚙', run: () => { syncSettingsUi(); settingsModal.classList.add('open'); } }
    ];
    const docEntries = items.map(it => ({ label: it.title, hint: it.type.toUpperCase(), run: () => openItem(it.id) }));
    const all = [...docEntries, ...actions].filter(e => !q || e.label.toLowerCase().includes(q) || e.hint.toLowerCase().includes(q));

    spotlightList.innerHTML = '';
    all.slice(0, 10).forEach(entry => {
      const btn = document.createElement('button');
      btn.className = 'spot-item tactile';
      btn.innerHTML = `<span>${escapeHtml(entry.label)}</span><span style="font-size:11px;color:var(--text-muted)">${escapeHtml(entry.hint)}</span>`;
      btn.addEventListener('click', () => { spotlightModal.classList.remove('open'); entry.run(); });
      spotlightList.appendChild(btn);
    });
  }

  // --- Security Lock Modal ---
  const lockModal = document.getElementById('lockModal');
  const lockPass = document.getElementById('lockPasswordInput');
  function openLockModal(mode, path, title) {
    lockMode = mode;
    pendingDecryptPath = path;
    document.getElementById('lockModalTitle').textContent = title;
    lockPass.value = '';
    lockModal.classList.add('open');
    lockPass.focus();
  }
  document.getElementById('btnLockCancel').addEventListener('click', () => lockModal.classList.remove('open'));
  document.getElementById('btnLockConfirm').addEventListener('click', () => {
    const pwd = lockPass.value;
    lockModal.classList.remove('open');
    if (lockMode === 'encrypt') postNative({ action: 'saveEncrypted', name: writeTitle.value, content: writeEditor.innerHTML, password: pwd });
    else if (lockMode === 'decrypt') postNative({ action: 'decryptFile', path: pendingDecryptPath, password: pwd });
  });

  // --- Global Keyboard Shortcuts ---
  document.addEventListener('keydown', (e) => {
    const inWrite = document.getElementById('view-write').classList.contains('active');
    const key = e.key.toLowerCase();

    if (e.ctrlKey && key === 'k') { e.preventDefault(); openSpotlight(); }
    else if (e.key === 'Escape') {
      spotlightModal.classList.remove('open');
      lockModal.classList.remove('open');
      renameModal.classList.remove('open');
      pageSetupModal.classList.remove('open');
      asciiModal.classList.remove('open');
      settingsModal.classList.remove('open');
      ctxMenu.classList.remove('open');
      slashMenu.classList.remove('open');
      hideImgFloatBar();
    } else if (e.ctrlKey && key === 'z' && inWrite && document.activeElement === writeEditor) {
      e.preventDefault();
      if (e.shiftKey) performRedo();
      else performUndo();
    } else if (e.ctrlKey && key === 'y' && inWrite && document.activeElement === writeEditor) {
      e.preventDefault();
      performRedo();
    } else if (e.ctrlKey && key === 'b' && inWrite && document.activeElement === writeEditor) {
      e.preventDefault(); document.execCommand('bold'); pushHistorySnapshot(true);
    } else if (e.ctrlKey && key === 'i' && inWrite && document.activeElement === writeEditor) {
      e.preventDefault(); document.execCommand('italic'); pushHistorySnapshot(true);
    } else if (e.ctrlKey && key === 'u' && inWrite && document.activeElement === writeEditor) {
      e.preventDefault(); document.execCommand('underline'); pushHistorySnapshot(true);
    } else if (e.ctrlKey && key === 's' && inWrite) {
      e.preventDefault(); postNative({ action: 'saveFile', name: writeTitle.value, content: writeEditor.innerHTML, ext: '.clyde' });
    } else if (e.ctrlKey && key === 'p' && inWrite) {
      e.preventDefault(); document.getElementById('btnWritePdf').click();
    } else if (e.ctrlKey && key === 'o') { e.preventDefault(); postNative({ action: 'openFile' }); }
    else if (e.ctrlKey && e.key === ',') { e.preventDefault(); document.execCommand('subscript', false, null); pushHistorySnapshot(true); }
    else if (e.ctrlKey && e.key === '.') { e.preventDefault(); document.execCommand('superscript', false, null); pushHistorySnapshot(true); }
    else if (e.ctrlKey && key === 'f' && inWrite) {
      e.preventDefault();
      findBar.classList.remove('hidden');
      document.getElementById('findInput').focus();
    } else if (e.key === 'F11') { e.preventDefault(); document.getElementById('sidebar').classList.toggle('collapsed'); }
    else if (document.fullscreenElement === slideCanvas) {
      const item = items.find(i => i.id === activeId);
      if (!item) return;
      if (e.key === 'ArrowRight' || e.key === ' ') { activeSlideIdx = Math.min(item.slides.length - 1, activeSlideIdx + 1); renderSlides(item); }
      else if (e.key === 'ArrowLeft') { activeSlideIdx = Math.max(0, activeSlideIdx - 1); renderSlides(item); }
    }
  });

  syncSettingsUi();
  loadStore();
  renderHub();
  postNative({ action: 'requestRam' });
})();
