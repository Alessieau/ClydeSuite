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
      } else if (msg.action === 'xlsxOpened') {
        importOpenedXlsx(msg);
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
      } else if (msg.action === 'collabStarted') {
        onCollabStarted(msg);
      } else if (msg.action === 'collabJoined') {
        onCollabJoined(msg);
      } else if (msg.action === 'collabRemoteSync') {
        onCollabRemoteSync(msg);
      } else if (msg.action === 'collabPeers') {
        collabState.peers = msg.peers || [];
        updateCollabUi();
      } else if (msg.action === 'collabMyRoleChanged') {
        collabState.myRole = msg.myRole || 'viewer';
        applyCollabReadOnly();
        updateCollabUi();
        showToast(collabState.myRole === 'editor' ? 'Accès Éditeur accordé' : 'Passé en Lecture seule');
      } else if (msg.action === 'startupCollabLink') {
        document.getElementById('collabCodeInput').value = msg.link || '';
        openCollabModal(false);
        showToast('Lien détecté — cliquez sur Rejoindre');
      } else if (msg.action === 'collabError') {
        playSound('error');
        showToast(msg.message || 'Erreur collaboration');
        resetCollabState();
      } else if (msg.action === 'collabDisconnected') {
        showToast('Session de collaboration terminée');
        resetCollabState();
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
    swSpellcheck?.classList.toggle('on', spellcheckEnabled);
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
    spellcheckEnabled = !spellcheckEnabled;
    getPages().forEach(p => { p.spellcheck = spellcheckEnabled; });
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
    if (e.repeat) return;
    if (['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'Tab', 'Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return;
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
        focusWriteEditor();
        document.execCommand('insertHTML', false, `<img class="clyde-img" src="${dataUrl}" style="width:65%" alt="Image" /><p><br></p>`);
        writeEditor.dispatchEvent(new Event('input'));
        playSound('save');
        showToast('Image insérée dans le texte');
      } else if (target === 'sheet') {
        const ref = targetCellRef || window.ClydeSheet.getAnchor();
        window.ClydeSheet.setImage(ref, dataUrl);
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

  let applyingRemoteCollab = false;
  let collabSyncTimer = null;

  function scheduleSave(onDone) {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      persistNow();
      if (onDone) onDone();
    }, 350);

    if (collabState.active && activeId === collabState.docId && !applyingRemoteCollab) {
      clearTimeout(collabSyncTimer);
      collabSyncTimer = setTimeout(() => {
        const doc = items.find(i => i.id === collabState.docId);
        if (doc) postNative({ action: 'collabSync', docId: doc.id, doc });
      }, 180);
    }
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
            <button class="file-pin tactile ${item.pinned ? 'pinned' : ''}" title="Favori"><svg class="icon" style="width:13.5px;height:13.5px;${item.pinned ? 'fill:currentColor;' : ''}" viewBox="0 0 24 24"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"></polygon></svg></button>
          </div>
          <div class="file-card-title">${escapeHtml(item.title)}</div>
          <div class="file-card-meta">Modifié à ${timeStr}</div>
        `;
        card.addEventListener('click', (e) => {
          if (e.target.closest('.file-pin')) {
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
      const it = {
        id: `s_${Date.now()}`, type: 'sheet', title: msg.name || 'Import CSV', updatedAt: Date.now(), pinned: false,
        sheets: [{ name: 'Feuille 1', cells, styles: {}, images: {}, cols: 16, rows: Math.max(35, lines.length + 5), frozenRow: false, condRules: [] }]
      };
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

  function importOpenedXlsx(msg) {
    const sheets = (msg.sheets || []).map(s => ({
      name: s.name || 'Feuille',
      cells: s.cells || {},
      styles: {}, images: {}, cols: 20, rows: 45, frozenRow: false, condRules: []
    }));
    const it = { id: `s_${Date.now()}`, type: 'sheet', title: msg.name || 'Classeur Excel', updatedAt: Date.now(), pinned: false, sheets };
    items.unshift(it);
    persistNow();
    openItem(it.id);
    showToast(`Excel importé (${sheets.length} feuille${sheets.length > 1 ? 's' : ''})`);
  }

  // --- Scoped Single-Document Collaboration (Links + Role Permissions) ---
  const collabModal = document.getElementById('collabModal');
  const collabState = { active: false, role: null, myRole: 'editor', docId: null, inviteLink: '', localLink: '', peers: [] };

  function isReadOnlyHere() {
    return collabState.active && activeId === collabState.docId && collabState.role === 'guest' && collabState.myRole !== 'editor';
  }

  function applyCollabReadOnly() {
    const ro = isReadOnlyHere();
    getPages().forEach(p => { p.contentEditable = ro ? 'false' : 'true'; });
    document.getElementById('writeTitle').readOnly = ro;
    document.getElementById('sheetTitle').readOnly = ro;
    document.getElementById('slideTitle').readOnly = ro;
    document.getElementById('slideTitleEdit').contentEditable = ro ? 'false' : 'true';
    document.getElementById('slideBodyEdit').contentEditable = ro ? 'false' : 'true';
    window.ClydeSheet?.setReadOnly?.(ro);
  }

  function updateCollabUi() {
    const isLive = collabState.active;
    document.getElementById('collabStatusPill').textContent = isLive
      ? (collabState.role === 'host' ? `Hôte • ${collabState.peers.length} en ligne` : (collabState.myRole === 'editor' ? 'Éditeur' : 'Lecteur seul'))
      : 'Hors ligne';
    document.getElementById('collabInactivePane').style.display = isLive ? 'none' : 'flex';
    document.getElementById('collabActivePane').style.display = isLive ? 'flex' : 'none';
    document.getElementById('collabCodeBox').style.display = (isLive && collabState.role === 'host') ? 'flex' : 'none';
    document.getElementById('collabInviteText').value = collabState.inviteLink || '';
    document.getElementById('collabLocalText').textContent = collabState.localLink || '';

    const peersEl = document.getElementById('collabPeersList');
    peersEl.innerHTML = '';
    collabState.peers.forEach(p => {
      const row = document.createElement('div');
      row.className = 'collab-peer-row';
      const isHostRow = p.role === 'host';
      const roleLabel = isHostRow ? 'Hôte' : (p.role === 'editor' ? 'Éditeur' : 'Lecteur');
      let controlsHtml = `<span class="save-pill">${roleLabel}</span>`;
      if (collabState.role === 'host' && !isHostRow) {
        controlsHtml = `
          <div style="display:flex;gap:4px;align-items:center">
            <button class="icon-pill-btn tactile" data-toggle-role="${escapeHtml(p.id)}" data-cur="${p.role}">${p.role === 'editor' ? 'Éditeur ⇄' : 'Lecteur ⇄'}</button>
            <button class="icon-pill-btn tactile" data-kick-peer="${escapeHtml(p.id)}" style="color:#f87171" title="Retirer">×</button>
          </div>`;
      }
      row.innerHTML = `<span><span style="color:var(--green)">●</span> ${escapeHtml(p.name)}</span>${controlsHtml}`;
      peersEl.appendChild(row);
    });

    document.querySelectorAll('.btn-collab').forEach(btn => {
      const sameDoc = isLive && activeId === collabState.docId;
      btn.classList.toggle('live', sameDoc);
      btn.textContent = sameDoc
        ? (collabState.myRole === 'viewer' ? `👁 Lecture (${collabState.peers.length})` : `👥 ${collabState.peers.length} en ligne`)
        : '👥 Collaborer';
    });
  }

  document.getElementById('collabPeersList')?.addEventListener('click', (e) => {
    const toggleBtn = e.target.closest('[data-toggle-role]');
    if (toggleBtn) {
      const nextRole = toggleBtn.dataset.cur === 'editor' ? 'viewer' : 'editor';
      postNative({ action: 'collabSetRole', peerId: toggleBtn.dataset.toggleRole, role: nextRole });
      return;
    }
    const kickBtn = e.target.closest('[data-kick-peer]');
    if (kickBtn) postNative({ action: 'collabKick', peerId: kickBtn.dataset.kickPeer });
  });

  document.getElementById('collabLiveDefaultRole')?.addEventListener('change', (e) => {
    postNative({ action: 'collabSetDefaultRole', role: e.target.value });
  });

  function resetCollabState() {
    collabState.active = false;
    collabState.role = null;
    collabState.myRole = 'editor';
    collabState.docId = null;
    collabState.inviteLink = '';
    collabState.localLink = '';
    collabState.peers = [];
    applyCollabReadOnly();
    updateCollabUi();
  }

  function openCollabModal(allowHost = true) {
    document.getElementById('btnCollabHost').style.display = allowHost && activeId ? 'inline-flex' : 'none';
    updateCollabUi();
    collabModal.classList.add('open');
  }

  document.querySelectorAll('.btn-collab').forEach(b => b.addEventListener('click', () => openCollabModal(true)));
  document.getElementById('btnHubJoinCollab')?.addEventListener('click', () => openCollabModal(false));
  document.getElementById('btnCollabClose')?.addEventListener('click', () => collabModal.classList.remove('open'));

  document.getElementById('btnCollabHost')?.addEventListener('click', () => {
    const doc = items.find(i => i.id === activeId);
    if (!doc) return;
    const userName = document.getElementById('collabUserInput').value.trim() || 'Hôte';
    const defaultRole = document.getElementById('collabDefaultRole').value || 'editor';
    document.getElementById('collabLiveDefaultRole').value = defaultRole;
    postNative({ action: 'collabHost', docId: doc.id, doc, userName, defaultRole });
  });

  document.getElementById('btnCollabJoin')?.addEventListener('click', () => {
    const code = document.getElementById('collabCodeInput').value.trim();
    const userName = document.getElementById('collabUserInput').value.trim() || 'Invité';
    if (!code) { showToast('Collez un lien d’invitation'); return; }
    postNative({ action: 'collabJoin', code, userName });
  });

  document.getElementById('btnCopyInvite')?.addEventListener('click', () => {
    navigator.clipboard?.writeText(collabState.inviteLink);
    showToast('Lien d’invitation copié !');
  });
  document.getElementById('btnCopyLocal')?.addEventListener('click', () => {
    navigator.clipboard?.writeText(collabState.localLink);
    showToast('Lien local copié !');
  });

  document.getElementById('btnCollabStop')?.addEventListener('click', () => {
    postNative({ action: 'collabLeave' });
    resetCollabState();
    collabModal.classList.remove('open');
    showToast('Partage arrêté');
  });

  function onCollabStarted(msg) {
    collabState.active = true;
    collabState.role = 'host';
    collabState.myRole = 'editor';
    collabState.docId = msg.docId;
    collabState.inviteLink = msg.inviteLink || '';
    collabState.localLink = msg.localLink || '';
    collabState.peers = msg.peers || [];
    updateCollabUi();
    playSound('save');
    showToast('Lien de partage prêt !');
  }

  function onCollabJoined(msg) {
    const shared = msg.doc;
    if (!shared || !shared.id) return;
    if (shared.type === 'write' && shared.content) shared.content = sanitizeHtml(shared.content);

    const existingIdx = items.findIndex(i => i.id === shared.id);
    if (existingIdx >= 0) items[existingIdx] = shared;
    else items.unshift(shared);
    persistNow();

    collabState.active = true;
    collabState.role = 'guest';
    collabState.myRole = msg.myRole || 'editor';
    collabState.docId = shared.id;
    collabState.peers = msg.peers || [];
    collabModal.classList.remove('open');
    openItem(shared.id);
    applyCollabReadOnly();
    updateCollabUi();
    playSound('save');
    showToast(`Connecté (${collabState.myRole === 'editor' ? 'Éditeur' : 'Lecteur seul'})`);
  }

  function onCollabRemoteSync(msg) {
    if (!collabState.active || msg.docId !== collabState.docId || !msg.doc) return;
    const remote = msg.doc;
    if (remote.type === 'write' && remote.content) remote.content = sanitizeHtml(remote.content);

    const idx = items.findIndex(i => i.id === msg.docId);
    if (idx < 0) return;
    items[idx] = remote;
    persistNow();

    if (activeId !== msg.docId) return;
    applyingRemoteCollab = true;
    try {
      if (remote.type === 'write') {
        writeTitle.value = remote.title;
        if (getWriteHtml() !== remote.content) {
          setWriteHtml(remote.content);
          updateWriteMetrics();
        }
        writeSavePill.textContent = `Modifié par ${msg.sender}`;
      } else if (remote.type === 'sheet') {
        window.ClydeSheet.open(remote);
      } else if (remote.type === 'slide') {
        openSlide(remote);
      }
      applyCollabReadOnly();
    } finally {
      applyingRemoteCollab = false;
    }
  }

  function openItem(id) {
    const item = items.find(i => i.id === id);
    if (!item) return;
    activeId = id;
    postNative({ action: 'setTitle', title: `${item.title} — ClydeSuite` });
    if (item.type === 'write') openWrite(item);
    if (item.type === 'sheet') openSheet(item);
    if (item.type === 'slide') openSlide(item);
    applyCollabReadOnly();
    updateCollabUi();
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
      showContextMenu(e.clientX, e.clientY, window.ClydeSheet.contextActions(cellEl.dataset.ref));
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

  // --- CLYDEWRITE (True Multi-Page Sheets + Tab Indent + Page Rail) ---
  const writeEditor = document.getElementById('writeEditor');
  const writeViewport = document.getElementById('writeViewport');
  const writeTitle = document.getElementById('writeTitle');
  const writeSavePill = document.getElementById('writeSavePill');
  const findBar = document.getElementById('findBar');
  const symbolPopover = document.getElementById('symbolPopover');
  const slashMenu = document.getElementById('slashMenu');
  const imgFloatBar = document.getElementById('imgFloatBar');
  const pageRailItems = document.getElementById('pageRailItems');
  let spellcheckEnabled = true;
  let lastFocusedPage = null;
  let currentLineHeight = '1.15';
  let currentParaSpacing = '0pt';
  let slashActiveIdx = 0;

  const DEFAULT_PAGE_CFG = {
    fmt: 'a4', orient: 'portrait', mTop: 20, mBottom: 20, mLeft: 22, mRight: 22,
    lineHeight: '1.15', paraSpacing: '0pt'
  };

  function normalizeParaSpacing(v) {
    if (v === '0.2em') return '4pt';
    if (v === '0.6em') return '8pt';
    if (v === '1.1em') return '12pt';
    return v || '0pt';
  }

  function getCurrentPageConfig(overrideCfg) {
    const stored = items.find(i => i.id === activeId)?.pageConfig || {};
    const merged = { ...DEFAULT_PAGE_CFG, ...stored, ...(overrideCfg || {}) };
    merged.lineHeight = merged.lineHeight || '1.15';
    merged.paraSpacing = normalizeParaSpacing(merged.paraSpacing);
    return merged;
  }

  function isSplitOrient(cfg) {
    return (cfg?.orient || getCurrentPageConfig().orient) === 'landscape-split';
  }

  function ensureParagraphSeparator() {
    try { document.execCommand('defaultParagraphSeparator', false, 'p'); } catch {}
  }

  function getPages() {
    return [...writeEditor.querySelectorAll('.clyde-page-inner')];
  }

  function getSheets() {
    return [...writeEditor.querySelectorAll('.clyde-page')];
  }

  function getSheetOfPage(page) {
    return page?.closest?.('.clyde-page') || page?.parentElement || null;
  }

  function getActivePage() {
    const active = document.activeElement?.closest?.('.clyde-page-inner');
    if (active && writeEditor.contains(active)) return active;
    if (lastFocusedPage && writeEditor.contains(lastFocusedPage)) return lastFocusedPage;
    return getPages()[0];
  }

  function focusWriteEditor() {
    ensureParagraphSeparator();
    const p = getActivePage();
    if (p) p.focus();
  }

  function placeCaretAtStart(el) {
    el.focus();
    const r = document.createRange();
    r.selectNodeContents(el);
    r.collapse(true);
    const s = window.getSelection();
    s.removeAllRanges();
    s.addRange(r);
  }

  function stylePageEl(innerEl, cfg) {
    const sheetEl = getSheetOfPage(innerEl);
    if (!sheetEl) return;
    const c = getCurrentPageConfig(cfg);
    const split = c.orient === 'landscape-split';
    sheetEl.classList.remove('fmt-a4', 'fmt-letter', 'fmt-wide', 'orient-landscape', 'orient-landscape-split');
    sheetEl.classList.add(`fmt-${c.fmt || 'a4'}`);
    if (c.orient === 'landscape') sheetEl.classList.add('orient-landscape');
    else if (split) sheetEl.classList.add('orient-landscape-split');
    const padL = split ? Math.max(8, Math.round((c.mLeft ?? 22) * 0.65)) : (c.mLeft ?? 22);
    const padR = split ? Math.max(8, Math.round((c.mRight ?? 22) * 0.65)) : (c.mRight ?? 22);
    sheetEl.style.padding = `${c.mTop ?? 20}mm ${padR}mm ${c.mBottom ?? 20}mm ${padL}mm`;
    innerEl.style.lineHeight = c.lineHeight || currentLineHeight || '1.15';
    innerEl.style.setProperty('--para-gap', c.paraSpacing || currentParaSpacing || '0pt');
    innerEl.spellcheck = spellcheckEnabled;
  }

  function createPageInner(html = '<p><br></p>', half = null) {
    const inner = document.createElement('div');
    inner.className = 'clyde-page-inner';
    inner.contentEditable = 'true';
    if (half) inner.dataset.half = half;
    inner.innerHTML = html || '<p><br></p>';
    return inner;
  }

  function createPageEl(html = '<p><br></p>', htmlRight = null, cfg = null) {
    const c = getCurrentPageConfig(cfg);
    const sheet = document.createElement('div');
    sheet.className = 'clyde-page';
    if (c.orient === 'landscape-split') {
      const leftInner = createPageInner(html || '<p><br></p>', 'left');
      const divider = document.createElement('div');
      divider.className = 'clyde-split-divider';
      divider.contentEditable = 'false';
      divider.setAttribute('aria-hidden', 'true');
      const rightInner = createPageInner(htmlRight !== null ? htmlRight : '<p><br></p>', 'right');
      sheet.appendChild(leftInner);
      sheet.appendChild(divider);
      sheet.appendChild(rightInner);
      stylePageEl(leftInner, c);
      stylePageEl(rightInner, c);
    } else {
      const inner = createPageInner(html || '<p><br></p>');
      sheet.appendChild(inner);
      stylePageEl(inner, c);
    }
    return sheet;
  }

  function getWriteHtml() {
    return getPages().map(p => p.innerHTML).join('<div class="clyde-page-break"></div>');
  }

  function setWriteHtml(html, cfg = null) {
    const c = getCurrentPageConfig(cfg);
    const parts = String(html || '<p><br></p>').split(/<div[^>]*class="clyde-page-break"[^>]*>.*?<\/div>/i);
    writeEditor.innerHTML = '';
    if (c.orient === 'landscape-split') {
      const list = parts.length ? parts : ['<p><br></p>'];
      for (let i = 0; i < list.length; i += 2) {
        const left = sanitizeHtml(list[i] || '<p><br></p>');
        const right = sanitizeHtml((i + 1 < list.length ? list[i + 1] : '') || '<p><br></p>');
        writeEditor.appendChild(createPageEl(left, right, c));
      }
    } else {
      const cleanParts = [...parts];
      while (cleanParts.length > 1) {
        const tail = cleanParts[cleanParts.length - 1].replace(/<[^>]+>/g, '').trim();
        if (!tail && !/<(img|table|hr|pre|details)/i.test(cleanParts[cleanParts.length - 1])) cleanParts.pop();
        else break;
      }
      (cleanParts.length ? cleanParts : ['<p><br></p>']).forEach(part => {
        writeEditor.appendChild(createPageEl(sanitizeHtml(part || '<p><br></p>'), null, c));
      });
    }
    lastFocusedPage = getPages()[0] || null;
    paginatePages();
    if (typeof hydrateCodeBlocks === 'function') hydrateCodeBlocks();
  }

  function wrapBareTextNodes(page) {
    for (const child of [...page.childNodes]) {
      if (child.nodeType === Node.TEXT_NODE && child.textContent.length > 0) {
        const p = document.createElement('p');
        child.replaceWith(p);
        p.appendChild(child);
      }
    }
  }

  function paginatePages() {
    let pages = getPages();
    if (!pages.length) {
      writeEditor.appendChild(createPageEl('<p><br></p>'));
      pages = getPages();
    }

    const sel = window.getSelection();
    const caretNode = sel && sel.rangeCount ? sel.getRangeAt(0).startContainer : null;

    for (let i = 0; i < pages.length; i++) {
      const page = pages[i];
      wrapBareTextNodes(page);
      let guard = 0;
      while (page.scrollHeight > page.clientHeight + 2 && guard++ < 60) {
        let nextPage = pages[i + 1];
        if (!nextPage) {
          const sheet = createPageEl('');
          nextPage = sheet.querySelector('.clyde-page-inner');
          nextPage.innerHTML = '';
          getSheetOfPage(page).after(sheet);
          pages = getPages();
        }
        const lastEl = page.lastElementChild;
        if (!lastEl) break;

        if (nextPage.children.length === 1 && !nextPage.textContent.trim() && !nextPage.querySelector('img,table,hr,pre,details')) {
          if (nextPage.firstElementChild?.tagName === 'P') nextPage.innerHTML = '';
        }

        if (page.children.length > 1) {
          const caretMoved = caretNode && (lastEl === caretNode || lastEl.contains(caretNode));
          nextPage.prepend(lastEl);
          if (caretMoved) {
            lastFocusedPage = nextPage;
            placeCaretAtStart(lastEl);
            getSheetOfPage(nextPage)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          }
        } else if ((lastEl.tagName === 'P' || lastEl.tagName === 'DIV') && lastEl.textContent.trim().includes(' ')) {
          const words = lastEl.textContent.split(' ');
          const splitP = document.createElement('p');
          const tailWords = [];
          while (words.length > 1 && page.scrollHeight > page.clientHeight + 2) {
            tailWords.unshift(words.pop());
            lastEl.textContent = words.join(' ');
          }
          splitP.textContent = tailWords.join(' ');
          if (splitP.textContent) {
            nextPage.prepend(splitP);
            if (caretNode && page.contains(caretNode)) {
              lastFocusedPage = nextPage;
              placeCaretAtEnd(splitP);
              getSheetOfPage(nextPage)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            }
          } else break;
        } else {
          break;
        }
      }
    }

    // Remove trailing empty sheets only if NOT currently focused
    const sheets = getSheets();
    for (let s = sheets.length - 1; s >= 1; s--) {
      const sheet = sheets[s];
      const inners = [...sheet.querySelectorAll('.clyde-page-inner')];
      if (inners.some(p => p === document.activeElement || p.contains(document.activeElement))) break;
      const allEmpty = inners.every(p => !p.textContent.trim() && !p.querySelector('img,table,hr,pre,details'));
      if (allEmpty) {
        if (inners.includes(lastFocusedPage)) lastFocusedPage = sheets[s - 1].querySelector('.clyde-page-inner');
        sheet.remove();
      } else {
        break;
      }
    }
    renderPageRail();
  }

  let manualRailLockUntil = 0;

  function setActivePageRailIdx(idx, total) {
    if (!pageRailItems) return;
    pageRailItems.querySelectorAll('.page-rail-item').forEach((el, i) => el.classList.toggle('active', i === idx));
    const pill = document.getElementById('pageCountPill');
    if (isSplitOrient()) {
      const half = getActivePage()?.dataset?.half === 'right' ? 'D' : 'G';
      pill.textContent = total <= 1 ? `Feuille 1 (${half})` : `Feuille ${idx + 1} / ${total} · ${half}`;
    } else {
      pill.textContent = total <= 1 ? 'Page 1' : `Page ${idx + 1} / ${total}`;
    }
  }

  function renderPageRail() {
    const sheets = getSheets();
    const railEl = document.getElementById('pageRail');
    if (!pageRailItems || !railEl) return;
    railEl.classList.toggle('hidden', sheets.length <= 1);
    const activeSheet = getCurrentVisiblePageIdx(sheets);

    if (sheets.length <= 1) {
      setActivePageRailIdx(0, 1);
      return;
    }

    if (pageRailItems.children.length === sheets.length) {
      setActivePageRailIdx(activeSheet, sheets.length);
      return;
    }

    pageRailItems.innerHTML = '';
    sheets.forEach((sheet, idx) => {
      const btn = document.createElement('button');
      btn.className = 'page-rail-item' + (idx === activeSheet ? ' active' : '');
      btn.title = isSplitOrient() ? `Feuille ${idx + 1} (G / D)` : `Page ${idx + 1}`;
      btn.innerHTML = `<span class="page-rail-label">${idx + 1}</span><span class="page-rail-tick"></span>`;
      btn.addEventListener('click', () => {
        manualRailLockUntil = Date.now() + 480;
        const firstInner = sheet.querySelector('.clyde-page-inner');
        lastFocusedPage = firstInner;
        setActivePageRailIdx(idx, sheets.length);
        sheet.scrollIntoView({ behavior: 'smooth', block: 'start' });
        if (firstInner) placeCaretAtStart(firstInner);
      });
      pageRailItems.appendChild(btn);
    });
    setActivePageRailIdx(activeSheet, sheets.length);
  }

  function getCurrentVisiblePageIdx(sheets = getSheets()) {
    if (!sheets.length) return 0;
    const focused = getSheetOfPage(document.activeElement?.closest?.('.clyde-page-inner'));
    if (Date.now() < manualRailLockUntil && focused) {
      const fIdx = sheets.indexOf(focused);
      if (fIdx >= 0) return fIdx;
    }
    if (writeViewport.scrollTop + writeViewport.clientHeight >= writeViewport.scrollHeight - 24) {
      return sheets.length - 1;
    }
    const vpRect = writeViewport.getBoundingClientRect();
    let bestIdx = 0;
    let bestOverlap = -1;
    sheets.forEach((sheet, idx) => {
      const r = sheet.getBoundingClientRect();
      const overlap = Math.max(0, Math.min(r.bottom, vpRect.bottom) - Math.max(r.top, vpRect.top));
      if (overlap > bestOverlap) {
        bestOverlap = overlap;
        bestIdx = idx;
      }
    });
    return bestIdx;
  }

  writeViewport.addEventListener('scroll', () => {
    if (Date.now() < manualRailLockUntil) return;
    const sheets = getSheets();
    setActivePageRailIdx(getCurrentVisiblePageIdx(sheets), sheets.length);
  });

  writeEditor.addEventListener('focusin', (e) => {
    const p = e.target.closest('.clyde-page-inner');
    if (p) {
      ensureParagraphSeparator();
      lastFocusedPage = p;
      const sheets = getSheets();
      const idx = sheets.indexOf(getSheetOfPage(p));
      if (idx >= 0) setActivePageRailIdx(idx, sheets.length);
    }
  });

  function jumpToOrCreateNextPage() {
    const curPage = getActivePage();
    const pages = getPages();
    const idx = pages.indexOf(curPage);
    if (idx < pages.length - 1) {
      const next = pages[idx + 1];
      lastFocusedPage = next;
      getSheetOfPage(next)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      placeCaretAtStart(next);
      renderPageRail();
      return;
    }
    const sheet = createPageEl('<p><br></p>');
    getSheetOfPage(curPage)?.after(sheet);
    const newInner = sheet.querySelector('.clyde-page-inner');
    lastFocusedPage = newInner;
    sheet.scrollIntoView({ behavior: 'smooth', block: 'start' });
    placeCaretAtStart(newInner);
    renderPageRail();
    pushHistorySnapshot(true);
    const item = items.find(i => i.id === activeId);
    if (item) { item.content = getWriteHtml(); scheduleSave(); }
    playSound('switch');
  }

  // --- Multi-Directional Arrow Navigation Across Pages, Slash Nav, Checklist Enter & Tab ---
  function getSafeCaretRect(range) {
    const rects = range.getClientRects();
    if (rects.length) return rects[0];
    const el = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
    return el ? el.getBoundingClientRect() : null;
  }

  function isCaretAtPageEdge(page, toStart) {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || !sel.isCollapsed) return false;
    const range = sel.getRangeAt(0);
    if (!page.contains(range.startContainer)) return false;
    const test = document.createRange();
    if (toStart) {
      test.setStart(page, 0);
      test.setEnd(range.startContainer, range.startOffset);
    } else {
      test.setStart(range.startContainer, range.startOffset);
      test.setEnd(page, page.childNodes.length);
    }
    return test.toString().replace(/\u200B/g, '').length === 0;
  }

  function isCaretOnVisualEdgeLine(page, isTop) {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || !sel.isCollapsed) return false;
    const range = sel.getRangeAt(0);
    const cRect = getSafeCaretRect(range);
    if (!cRect || cRect.height === 0) return isCaretAtPageEdge(page, isTop);

    const edgeEl = (isTop ? page.firstElementChild : page.lastElementChild) || page;
    const edgeRange = document.createRange();
    edgeRange.selectNodeContents(edgeEl);
    edgeRange.collapse(isTop);
    const eRect = getSafeCaretRect(edgeRange) || edgeEl.getBoundingClientRect();
    if (!eRect || eRect.height === 0) return isCaretAtPageEdge(page, isTop);
    return isTop ? (cRect.top <= eRect.top + 8) : (cRect.bottom >= eRect.bottom - 8);
  }

  function placeCaretAtVisualX(targetPage, clientX, fromTop) {
    targetPage.focus();
    const pRect = targetPage.getBoundingClientRect();
    const firstEl = fromTop ? targetPage.firstElementChild : targetPage.lastElementChild;
    const fRect = firstEl ? firstEl.getBoundingClientRect() : pRect;
    const targetY = fromTop ? Math.min(pRect.bottom - 6, fRect.top + 8) : Math.max(pRect.top + 6, fRect.bottom - 8);
    const targetX = Math.max(pRect.left + 4, Math.min(pRect.right - 4, clientX || (pRect.left + 20)));

    if (document.caretRangeFromPoint) {
      const r = document.caretRangeFromPoint(targetX, targetY);
      if (r && targetPage.contains(r.startContainer)) {
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(r);
        getSheetOfPage(targetPage)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        return;
      }
    }
    if (fromTop) placeCaretAtStart(targetPage);
    else placeCaretAtEnd(targetPage);
    getSheetOfPage(targetPage)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function moveSlashSelection(delta) {
    const itemsEls = [...slashMenu.querySelectorAll('.slash-item')];
    if (!itemsEls.length) return;
    slashActiveIdx = (slashActiveIdx + delta + itemsEls.length) % itemsEls.length;
    itemsEls.forEach((el, i) => el.classList.toggle('active', i === slashActiveIdx));
    itemsEls[slashActiveIdx]?.scrollIntoView({ block: 'nearest' });
  }

  writeEditor.addEventListener('keydown', (e) => {
    // 1. Slash Menu Keyboard Navigation (↑ / ↓ / Enter / Tab)
    if (slashMenu.classList.contains('open')) {
      if (e.key === 'ArrowDown') { e.preventDefault(); moveSlashSelection(1); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); moveSlashSelection(-1); return; }
      if (e.key === 'Enter' || e.key === 'Tab') {
        const itemsEls = slashMenu.querySelectorAll('.slash-item');
        if (itemsEls[slashActiveIdx]) {
          e.preventDefault();
          itemsEls[slashActiveIdx].click();
          return;
        }
      }
    }

    // 1b. Code Block Editing UX (Enter = newline, Shift+Enter = exit block, Tab = 2 spaces)
    const inCodePre = e.target.closest?.('.clyde-code-pre');
    if (inCodePre) {
      if (e.key === 'Enter' && e.shiftKey) {
        e.preventDefault();
        const wrap = inCodePre.closest('.clyde-code-wrap') || inCodePre;
        let next = wrap.nextElementSibling;
        if (!next || !['P', 'DIV', 'H1', 'H2', 'H3'].includes(next.tagName)) {
          next = document.createElement('p');
          next.innerHTML = '<br>';
          wrap.after(next);
        }
        placeCaretAtStart(next);
        writeEditor.dispatchEvent(new Event('input'));
        return;
      }
      if (e.key === 'Enter' && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        document.execCommand('insertText', false, '\n');
        highlightCodeBlock(inCodePre);
        writeEditor.dispatchEvent(new Event('input'));
        return;
      }
      if (e.key === 'Tab') {
        e.preventDefault();
        document.execCommand('insertText', false, '  ');
        highlightCodeBlock(inCodePre);
        pushHistorySnapshot(true);
        writeEditor.dispatchEvent(new Event('input'));
        return;
      }
    }

    // 2. Ctrl+Enter -> Create / Jump to Next Page
    if (e.ctrlKey && e.key === 'Enter') {
      e.preventDefault();
      jumpToOrCreateNextPage();
      return;
    }

    // 3. Interactive Checklist Enter behavior
    if (e.key === 'Enter' && !e.shiftKey) {
      const sel = window.getSelection();
      const node = sel?.anchorNode;
      const checkRow = node && (node.nodeType === 1 ? node : node.parentElement)?.closest('.clyde-check-row');
      if (checkRow) {
        e.preventDefault();
        const txt = checkRow.querySelector('.clyde-check-text')?.textContent.trim() || '';
        if (!txt) {
          const p = document.createElement('p');
          p.innerHTML = '<br>';
          checkRow.replaceWith(p);
          placeCaretAtStart(p);
        } else {
          const nextRow = document.createElement('div');
          nextRow.className = 'clyde-check-row';
          nextRow.innerHTML = '<span class="clyde-check-box" contenteditable="false"></span><span class="clyde-check-text"><br></span>';
          checkRow.after(nextRow);
          placeCaretAtStart(nextRow.querySelector('.clyde-check-text'));
        }
        pushHistorySnapshot(true);
        writeEditor.dispatchEvent(new Event('input'));
        return;
      }
    }

    // 4. Multi-directional Arrow Navigation Across Pages
    if (!e.ctrlKey && !e.altKey && !e.shiftKey && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
      const page = getActivePage();
      const pages = getPages();
      const idx = pages.indexOf(page);
      if (idx < 0) return;

      if (e.key === 'ArrowLeft' && idx > 0 && isCaretAtPageEdge(page, true)) {
        e.preventDefault();
        const prev = pages[idx - 1];
        lastFocusedPage = prev;
        placeCaretAtEnd(prev);
        getSheetOfPage(prev)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        return;
      }
      if (e.key === 'ArrowRight' && idx < pages.length - 1 && isCaretAtPageEdge(page, false)) {
        e.preventDefault();
        const next = pages[idx + 1];
        lastFocusedPage = next;
        placeCaretAtStart(next);
        getSheetOfPage(next)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        return;
      }
      if (e.key === 'ArrowUp' && idx > 0 && isCaretOnVisualEdgeLine(page, true)) {
        e.preventDefault();
        const sel = window.getSelection();
        const rect = sel?.rangeCount ? getSafeCaretRect(sel.getRangeAt(0)) : null;
        const prev = pages[idx - 1];
        lastFocusedPage = prev;
        placeCaretAtVisualX(prev, rect?.left, false);
        return;
      }
      if (e.key === 'ArrowDown' && idx < pages.length - 1 && isCaretOnVisualEdgeLine(page, false)) {
        e.preventDefault();
        const sel = window.getSelection();
        const rect = sel?.rangeCount ? getSafeCaretRect(sel.getRangeAt(0)) : null;
        const next = pages[idx + 1];
        lastFocusedPage = next;
        placeCaretAtVisualX(next, rect?.left, true);
        return;
      }
    }

    // 5. Tab / Shift+Tab indentation
    if (e.key === 'Tab') {
      e.preventDefault();
      const sel = window.getSelection();
      const node = sel?.anchorNode;
      const inList = node && (node.nodeType === 1 ? node : node.parentElement)?.closest('li');
      if (inList) {
        document.execCommand(e.shiftKey ? 'outdent' : 'indent', false, null);
      } else if (e.shiftKey) {
        document.execCommand('outdent', false, null);
      } else {
        document.execCommand('insertHTML', false, '&nbsp;&nbsp;&nbsp;&nbsp;');
      }
      pushHistorySnapshot(true);
      writeEditor.dispatchEvent(new Event('input'));
    } else if (e.key === 'Backspace') {
      const page = getActivePage();
      const pages = getPages();
      const idx = pages.indexOf(page);
      if (idx > 0 && !page.textContent.trim() && !page.querySelector('img,table,hr,pre,details')) {
        e.preventDefault();
        const prev = pages[idx - 1];
        const curSheet = getSheetOfPage(page);
        const sameSheet = curSheet && curSheet === getSheetOfPage(prev);
        if (!sameSheet && curSheet) {
          const inners = [...curSheet.querySelectorAll('.clyde-page-inner')];
          if (inners.every(p => !p.textContent.trim() && !p.querySelector('img,table,hr,pre,details'))) {
            curSheet.remove();
          }
        } else if (!page.children.length) {
          page.innerHTML = '<p><br></p>';
        }
        lastFocusedPage = prev;
        placeCaretAtEnd(prev);
        getSheetOfPage(prev)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        renderPageRail();
        writeEditor.dispatchEvent(new Event('input'));
      } else if (idx > 0 && isCaretAtPageEdge(page, true)) {
        e.preventDefault();
        const prev = pages[idx - 1];
        const firstBlock = page.firstElementChild;
        if (firstBlock && prev.scrollHeight + 24 <= prev.clientHeight) {
          prev.appendChild(firstBlock);
          if (!page.children.length) page.innerHTML = '<p><br></p>';
          lastFocusedPage = prev;
          placeCaretAtStart(firstBlock);
          paginatePages();
          writeEditor.dispatchEvent(new Event('input'));
        } else {
          lastFocusedPage = prev;
          placeCaretAtEnd(prev);
          getSheetOfPage(prev)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      }
    }
  });

  const SYMBOLS = ['₀','₁','₂','₃','₄','₅','₆','₇','₈','₉','⁰','¹','²','³','⁴','⁵','α','β','γ','δ','π','Σ','√','∫','∞','≈','≠','≤','≥','→','±','°'];
  const symbolGrid = document.getElementById('symbolGrid');
  SYMBOLS.forEach(sym => {
    const b = document.createElement('button');
    b.className = 'sym-btn tactile';
    b.textContent = sym;
    b.addEventListener('click', () => {
      focusWriteEditor();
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

  // --- Cursor-Preserving Word-Grouped Undo / Redo Stack ---
  let undoStack = [];
  let redoStack = [];
  let undoPauseTimer = null;

  function getCaretPosInfo() {
    const page = getActivePage();
    const pages = getPages();
    const pageIdx = Math.max(0, pages.indexOf(page));
    let charOffset = 0;
    const sel = window.getSelection();
    if (page && sel && sel.rangeCount && page.contains(sel.getRangeAt(0).startContainer)) {
      const r = document.createRange();
      r.setStart(page, 0);
      r.setEnd(sel.getRangeAt(0).startContainer, sel.getRangeAt(0).startOffset);
      charOffset = r.toString().length;
    }
    return { pageIdx, charOffset };
  }

  function restoreCaretPosInfo(info) {
    const pages = getPages();
    const page = pages[Math.min(info?.pageIdx ?? 0, Math.max(0, pages.length - 1))];
    if (!page) return;
    lastFocusedPage = page;
    page.focus();
    let remaining = info?.charOffset ?? 0;
    const walker = document.createTreeWalker(page, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      if (remaining <= node.length) {
        const r = document.createRange();
        r.setStart(node, remaining);
        r.collapse(true);
        const s = window.getSelection();
        s.removeAllRanges();
        s.addRange(r);
        return;
      }
      remaining -= node.length;
    }
    placeCaretAtEnd(page);
  }

  function resetHistory(initialHtml) {
    undoStack = [{ html: initialHtml, pos: { pageIdx: 0, charOffset: 0 } }];
    redoStack = [];
  }

  function pushHistorySnapshot(force = false) {
    const html = getWriteHtml();
    if (undoStack.length && undoStack[undoStack.length - 1].html === html) return;
    if (!force && undoStack.length) {
      clearTimeout(undoPauseTimer);
      undoPauseTimer = setTimeout(() => {
        const cur = getWriteHtml();
        if (!undoStack.length || undoStack[undoStack.length - 1].html !== cur) {
          undoStack.push({ html: cur, pos: getCaretPosInfo() });
          if (undoStack.length > 80) undoStack.shift();
          redoStack = [];
        }
      }, 650);
      return;
    }
    clearTimeout(undoPauseTimer);
    undoStack.push({ html, pos: getCaretPosInfo() });
    if (undoStack.length > 80) undoStack.shift();
    redoStack = [];
  }

  function performUndo() {
    clearTimeout(undoPauseTimer);
    const cur = getWriteHtml();
    if (undoStack.length && undoStack[undoStack.length - 1].html !== cur) {
      undoStack.push({ html: cur, pos: getCaretPosInfo() });
    }
    if (undoStack.length <= 1) return;
    const popped = undoStack.pop();
    redoStack.push(popped);
    const prev = undoStack[undoStack.length - 1];
    setWriteHtml(prev.html);
    restoreCaretPosInfo(prev.pos);
    syncWriteAfterHistory();
    playSound('tap');
  }

  function performRedo() {
    if (!redoStack.length) return;
    const next = redoStack.pop();
    undoStack.push(next);
    setWriteHtml(next.html);
    restoreCaretPosInfo(next.pos);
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
    updateWriteToolbarState();
    const item = items.find(i => i.id === activeId);
    if (item) {
      item.content = getWriteHtml();
      item.updatedAt = Date.now();
      scheduleSave(() => { writeSavePill.textContent = 'Enregistré'; });
    }
  }

  function openWrite(item) {
    writeTitle.value = item.title;
    const cfg = { ...DEFAULT_PAGE_CFG, ...(item.pageConfig || {}) };
    cfg.lineHeight = cfg.lineHeight || '1.15';
    cfg.paraSpacing = normalizeParaSpacing(cfg.paraSpacing);
    currentLineHeight = cfg.lineHeight;
    currentParaSpacing = cfg.paraSpacing;
    document.getElementById('lineHeightSelect').value = currentLineHeight;
    document.getElementById('paraSpacingSelect').value = currentParaSpacing;
    const layoutSel = document.getElementById('pageLayoutSelect');
    if (layoutSel) layoutSel.value = cfg.orient || 'portrait';
    setWriteHtml(item.content || '<p><br></p>', cfg);
    resetHistory(getWriteHtml());
    applyPageConfig(cfg);
    updateWriteMetrics();
    switchView('write');
    ensureParagraphSeparator();
  }

  function syncSidebarTitle(id, title) {
    const el = document.querySelector(`.mini-doc[data-doc-id="${id}"] .mini-doc-title`);
    if (el) el.textContent = title;
  }

  writeTitle.addEventListener('input', () => {
    const item = items.find(i => i.id === activeId);
    if (!item) return;
    item.title = writeTitle.value.trim() || 'Document sans titre';
    item.updatedAt = Date.now();
    syncSidebarTitle(item.id, item.title);
    postNative({ action: 'setTitle', title: `${item.title} — ClydeSuite` });
    writeSavePill.textContent = 'Enregistrement...';
    scheduleSave(() => { writeSavePill.textContent = 'Enregistré'; });
  });

  // Paste handler: supports pasted screenshots/images, plain text inside code blocks, AND sanitized HTML
  writeEditor.addEventListener('paste', (e) => {
    const imgItem = [...(e.clipboardData?.items || [])].find(it => it.type.startsWith('image/'));
    if (imgItem) {
      e.preventDefault();
      insertImageIntoTarget(imgItem.getAsFile(), 'write');
      return;
    }
    const inCodePre = e.target.closest?.('.clyde-code-pre, pre:not(.clyde-ascii)');
    if (inCodePre) {
      e.preventDefault();
      const plain = (e.clipboardData?.getData('text/plain') || '').replace(/\r\n?/g, '\n');
      document.execCommand('insertText', false, plain);
      highlightCodeBlock(inCodePre);
      pushHistorySnapshot(true);
      writeEditor.dispatchEvent(new Event('input'));
      return;
    }
    const html = e.clipboardData?.getData('text/html');
    if (html) {
      e.preventDefault();
      document.execCommand('insertHTML', false, sanitizeHtml(html));
    }
  });

  // Click handler for interactive checklists, tags, definition pills, TOC & image floating bar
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

    if (e.target.classList.contains('clyde-tag')) {
      const colors = ['iris', 'green', 'blue', 'amber', 'red'];
      const cur = e.target.getAttribute('data-color') || 'iris';
      const next = colors[(colors.indexOf(cur) + 1) % colors.length];
      e.target.setAttribute('data-color', next);
      playSound('script');
      writeEditor.dispatchEvent(new Event('input'));
      return;
    }

    if (e.target.classList.contains('clyde-def-pill')) {
      const labels = ['Définition', 'Théorème', 'Exemple', 'Formule', 'Important'];
      const cur = e.target.textContent.trim();
      e.target.textContent = labels[(labels.indexOf(cur) + 1) % labels.length];
      playSound('script');
      writeEditor.dispatchEvent(new Event('input'));
      return;
    }

    if (e.target.classList.contains('clyde-toc-item')) {
      const idx = parseInt(e.target.getAttribute('data-hidx'), 10);
      const headings = writeEditor.querySelectorAll('h1, h2, h3');
      if (headings[idx]) headings[idx].scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }

    if (e.target.classList.contains('clyde-code-copy')) {
      const wrap = e.target.closest('.clyde-code-wrap');
      const pre = wrap?.querySelector('.clyde-code-pre');
      if (pre) {
        navigator.clipboard?.writeText(extractCodeText(pre)).catch(() => {});
        const prevTxt = e.target.textContent;
        e.target.textContent = 'Copié ✓';
        playSound('script');
        setTimeout(() => { e.target.textContent = prevTxt; }, 1200);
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
    focusWriteEditor();
    document.execCommand('insertHTML', false, '<div class="clyde-check-row"><span class="clyde-check-box" contenteditable="false"></span><span class="clyde-check-text">Tâche à faire</span></div><p><br></p>');
    writeEditor.dispatchEvent(new Event('input'));
  }

  function insertCalloutBlock() {
    focusWriteEditor();
    document.execCommand('insertHTML', false, '<div class="clyde-callout"><strong>Note :</strong> Point important à retenir.</div><p><br></p>');
    pushHistorySnapshot(true);
    writeEditor.dispatchEvent(new Event('input'));
  }

  function insertToggleBlock() {
    focusWriteEditor();
    document.execCommand('insertHTML', false, '<details class="clyde-toggle" open><summary>Titre déployable</summary><div class="clyde-toggle-body">Contenu détaillé à afficher ou masquer...</div></details><p><br></p>');
    pushHistorySnapshot(true);
    writeEditor.dispatchEvent(new Event('input'));
  }

  // --- Hover Definition Chip & Tooltip ---
  const defHoverTooltip = document.getElementById('defHoverTooltip');
  const defTooltipWord = document.getElementById('defTooltipWord');
  const defTooltipBody = document.getElementById('defTooltipBody');
  const defModal = document.getElementById('defModal');
  const defWordInput = document.getElementById('defWordInput');
  const defTextInput = document.getElementById('defTextInput');
  let editingDefChip = null;

  writeEditor.addEventListener('mouseover', (e) => {
    const chip = e.target.closest('.clyde-def-chip');
    if (!chip) return;
    defTooltipWord.textContent = chip.textContent;
    defTooltipBody.textContent = chip.getAttribute('data-def') || 'Double-cliquez pour modifier la définition';
    const r = chip.getBoundingClientRect();
    defHoverTooltip.style.left = Math.min(r.left, window.innerWidth - 320) + 'px';
    defHoverTooltip.style.top = (r.top > 100 ? r.top - 64 : r.bottom + 8) + 'px';
    defHoverTooltip.classList.add('open');
  });

  writeEditor.addEventListener('mouseout', (e) => {
    if (e.target.closest('.clyde-def-chip')) defHoverTooltip.classList.remove('open');
  });

  writeEditor.addEventListener('dblclick', (e) => {
    const chip = e.target.closest('.clyde-def-chip');
    if (chip) {
      e.preventDefault();
      openDefModal(chip);
    }
  });

  function openDefModal(chip = null) {
    editingDefChip = chip;
    if (chip) {
      defWordInput.value = chip.textContent;
      defTextInput.value = chip.getAttribute('data-def') || '';
    } else {
      const sel = window.getSelection();
      defWordInput.value = sel && !sel.isCollapsed ? sel.toString().trim() : '';
      defTextInput.value = '';
    }
    defModal.classList.add('open');
    (defWordInput.value ? defTextInput : defWordInput).focus();
  }

  document.getElementById('btnDefCancel').addEventListener('click', () => defModal.classList.remove('open'));
  document.getElementById('btnDefSave').addEventListener('click', () => {
    const word = defWordInput.value.trim() || 'Terme';
    const def = defTextInput.value.trim() || 'Définition...';
    defModal.classList.remove('open');
    if (editingDefChip) {
      editingDefChip.textContent = word;
      editingDefChip.setAttribute('data-def', def);
      editingDefChip = null;
      pushHistorySnapshot(true);
      writeEditor.dispatchEvent(new Event('input'));
    } else {
      focusWriteEditor();
      document.execCommand('insertHTML', false, `<span class="clyde-def-chip" data-def="${escapeHtml(def)}">${escapeHtml(word)}</span>&nbsp;`);
      pushHistorySnapshot(true);
      writeEditor.dispatchEvent(new Event('input'));
    }
    playSound('script');
  });

  function insertDefinitionBlock() {
    openDefModal(null);
  }

  function insertPageBreak() {
    jumpToOrCreateNextPage();
  }

  function insertInlineTag() {
    focusWriteEditor();
    document.execCommand('insertHTML', false, '<span class="clyde-tag" data-color="iris" title="Cliquer pour changer la couleur">Étiquette</span>&nbsp;');
    pushHistorySnapshot(true);
    writeEditor.dispatchEvent(new Event('input'));
  }

  function insertTwoColumns() {
    focusWriteEditor();
    document.execCommand('insertHTML', false, '<div class="clyde-cols-2"><div class="clyde-col-pane"><strong>Colonne 1</strong><p>Texte ici...</p></div><div class="clyde-col-pane"><strong>Colonne 2</strong><p>Texte ici...</p></div></div><p><br></p>');
    pushHistorySnapshot(true);
    writeEditor.dispatchEvent(new Event('input'));
  }

  // --- Syntax-Highlighted Code Block Engine (Low-RAM Single-Pass Scanner) ---
  const CODE_KWS = {
    js: new Set(['const','let','var','function','return','if','else','for','while','do','switch','case','break','continue','default','class','extends','new','import','from','export','async','await','try','catch','finally','throw','typeof','instanceof','in','of','yield','this','super']),
    py: new Set(['def','class','return','if','elif','else','for','while','break','continue','pass','import','from','as','with','try','except','finally','raise','yield','lambda','async','await','in','is','not','and','or','global','nonlocal','del','self']),
    cs: new Set(['using','namespace','class','struct','interface','enum','record','public','private','protected','internal','static','readonly','const','void','var','int','string','bool','double','float','decimal','long','async','await','return','if','else','for','foreach','while','switch','case','break','new','try','catch','finally','throw','this','base','override','virtual']),
    sql: new Set(['select','from','where','insert','into','values','update','set','delete','create','table','alter','drop','join','inner','left','right','on','group','by','order','having','limit','as','and','or','not','in','is','like','distinct','count','sum','avg']),
    bash: new Set(['if','then','else','elif','fi','for','in','do','done','while','case','esac','function','return','export','local','echo','exit','cd','ls','grep','git','npm','dotnet','python','sudo'])
  };
  const CODE_TYPES = new Set(['Array','Object','String','Number','Boolean','Promise','Map','Set','Math','Console','Task','List','Dictionary','DateTime','JsonDocument','Exception','Window','Document','Element','HTMLElement']);
  const CODE_LITS = new Set(['true','false','null','undefined','NaN','Infinity','None','True','False']);

  function detectCodeLang(code) {
    const s = String(code || '');
    if (/^\s*[{[]/.test(s) && /"\w+"\s*:/.test(s)) return 'json';
    if (/<\/?[a-zA-Z][\w:-]*[\s>]/.test(s) && /<\/[a-zA-Z]|\/>/.test(s)) return 'html';
    if (/(?:^|\n)\s*(?:def\s+\w+|elif\s+|from\s+\w+\s+import\s+|print\s*\()/.test(s)) return 'py';
    if (/\b(?:namespace|using\s+System|public\s+(?:class|static|async)|Console\.Write|var\s+\w+\s*=)/.test(s) && !/const\s+\w+\s*=/.test(s)) return 'cs';
    if (/\b(?:SELECT|INSERT\s+INTO|UPDATE|CREATE\s+TABLE|WHERE|INNER\s+JOIN|ORDER\s+BY)\b/i.test(s)) return 'sql';
    if (/(?:^|\n)\s*[.#@]?[\w-]+\s*\{[^}]*:[^}]*\}/.test(s)) return 'css';
    if (/(?:^|\n)\s*(?:#!\/bin|echo\s+|Write-Host|\$[A-Za-z_]\w*\s*=|git\s+|dotnet\s+)/.test(s)) return 'bash';
    return 'js';
  }

  function tokenizeCodeHtml(raw, lang = 'auto') {
    const clean = String(raw || '').replace(/\r\n?/g, '\n');
    const eff = (!lang || lang === 'auto') ? detectCodeLang(clean) : lang;
    let html = '';

    if (eff === 'html') {
      const rx = /(<!--[\s\S]*?-->)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(<\/?[A-Za-z][\w:-]*|\/>|>)|([ \t]+)([A-Za-z_:][\w:.-]*)(\s*=)/g;
      let last = 0, m;
      while ((m = rx.exec(clean)) !== null) {
        if (m.index > last) html += escapeHtml(clean.slice(last, m.index));
        if (m[1]) html += `<span class="tok-cm">${escapeHtml(m[1])}</span>`;
        else if (m[2]) html += `<span class="tok-str">${escapeHtml(m[2])}</span>`;
        else if (m[3]) html += `<span class="tok-tag">${escapeHtml(m[3])}</span>`;
        else if (m[5]) html += `${escapeHtml(m[4])}<span class="tok-attr">${escapeHtml(m[5])}</span><span class="tok-op">${escapeHtml(m[6])}</span>`;
        last = rx.lastIndex;
      }
      if (last < clean.length) html += escapeHtml(clean.slice(last));
    } else if (eff === 'css') {
      const rx = /(\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(#[0-9a-fA-F]{3,8}\b|\b\d+(?:\.\d+)?(?:px|pt|em|rem|mm|vh|vw|%|deg|s|ms)?\b)|(@[a-zA-Z-]+|!important)|([a-zA-Z-]+(?=\s*:))|([.#][a-zA-Z_-][\w-]*)/g;
      let last = 0, m;
      while ((m = rx.exec(clean)) !== null) {
        if (m.index > last) html += escapeHtml(clean.slice(last, m.index));
        if (m[1]) html += `<span class="tok-cm">${escapeHtml(m[1])}</span>`;
        else if (m[2]) html += `<span class="tok-str">${escapeHtml(m[2])}</span>`;
        else if (m[3]) html += `<span class="tok-num">${escapeHtml(m[3])}</span>`;
        else if (m[4]) html += `<span class="tok-kw">${escapeHtml(m[4])}</span>`;
        else if (m[5]) html += `<span class="tok-prop">${escapeHtml(m[5])}</span>`;
        else if (m[6]) html += `<span class="tok-tag">${escapeHtml(m[6])}</span>`;
        last = rx.lastIndex;
      }
      if (last < clean.length) html += escapeHtml(clean.slice(last));
    } else {
      const rx = /(\/\*[\s\S]*?\*\/)|(\/\/[^\n]*|--[^\n]*|#[^\n]*)|(`(?:\\.|[^`\\])*`|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(@[A-Za-z_]\w*|\$[A-Za-z_]\w*)|(\b(?:0x[\da-fA-F_]+|0b[01_]+|\d[\d_]*(?:\.[\d_]+)?(?:[eE][+-]?\d+)?[fFdDlLmM]?)\b)|(\b[A-Za-z_$][\w$]*\b)([ \t]*\()?|([=+\-*/<>!&|^~?:%]+)/g;
      const kws = CODE_KWS[eff] || CODE_KWS.js;
      let last = 0, m;
      while ((m = rx.exec(clean)) !== null) {
        if (m.index > last) html += escapeHtml(clean.slice(last, m.index));
        if (m[1]) html += `<span class="tok-cm">${escapeHtml(m[1])}</span>`;
        else if (m[2]) {
          const isHashCm = m[2].startsWith('#');
          if (!isHashCm || eff === 'py' || eff === 'bash') html += `<span class="tok-cm">${escapeHtml(m[2])}</span>`;
          else if (eff === 'cs') html += `<span class="tok-kw">${escapeHtml(m[2])}</span>`;
          else html += escapeHtml(m[2]);
        } else if (m[3]) {
          if (eff === 'json' && /^\s*:/.test(clean.slice(rx.lastIndex))) html += `<span class="tok-prop">${escapeHtml(m[3])}</span>`;
          else html += `<span class="tok-str">${escapeHtml(m[3])}</span>`;
        } else if (m[4]) html += `<span class="tok-var">${escapeHtml(m[4])}</span>`;
        else if (m[5]) html += `<span class="tok-num">${escapeHtml(m[5])}</span>`;
        else if (m[6]) {
          const w = m[6];
          const wLow = eff === 'sql' ? w.toLowerCase() : w;
          const tailParen = m[7] ? escapeHtml(m[7]) : '';
          if (kws.has(wLow)) html += `<span class="tok-kw">${escapeHtml(w)}</span>${tailParen}`;
          else if (CODE_LITS.has(w)) html += `<span class="tok-num">${escapeHtml(w)}</span>${tailParen}`;
          else if (CODE_TYPES.has(w) || /^[A-Z][A-Za-z0-9_]{1,}$/.test(w)) html += `<span class="tok-type">${escapeHtml(w)}</span>${tailParen}`;
          else if (m[7]) html += `<span class="tok-fn">${escapeHtml(w)}</span>${tailParen}`;
          else html += `${escapeHtml(w)}${tailParen}`;
        } else if (m[8]) html += `<span class="tok-op">${escapeHtml(m[8])}</span>`;
        last = rx.lastIndex;
      }
      if (last < clean.length) html += escapeHtml(clean.slice(last));
    }

    if (clean.length === 0 || clean.endsWith('\n')) html += '<br class="clyde-code-eol">';
    return html;
  }

  function extractCodeText(preEl) {
    if (!preEl) return '';
    let out = '';
    const walk = (node) => {
      if (node.nodeType === Node.TEXT_NODE) { out += node.nodeValue; return; }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      if (node.tagName === 'BR') {
        if (!node.classList.contains('clyde-code-eol')) out += '\n';
        return;
      }
      const isLineBox = node !== preEl && (node.tagName === 'DIV' || node.tagName === 'P');
      if (isLineBox && out.length > 0 && !out.endsWith('\n')) out += '\n';
      for (const ch of node.childNodes) walk(ch);
    };
    walk(preEl);
    return out.replace(/\u200B/g, '');
  }

  function measureCodeCaret(preEl) {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || !preEl.contains(sel.anchorNode)) return null;
    const range = sel.getRangeAt(0);
    let count = 0;
    let found = false;
    const countNodeChars = (n) => {
      if (n.nodeType === Node.TEXT_NODE) count += n.nodeValue.length;
      else if (n.nodeType === Node.ELEMENT_NODE) {
        if (n.tagName === 'BR') { if (!n.classList.contains('clyde-code-eol')) count += 1; }
        else for (const ch of n.childNodes) countNodeChars(ch);
      }
    };
    const walk = (node) => {
      if (found) return;
      if (node === range.startContainer) {
        if (node.nodeType === Node.TEXT_NODE) {
          count += range.startOffset;
          found = true;
          return;
        }
        const limit = Math.min(range.startOffset, node.childNodes.length);
        for (let i = 0; i < limit; i++) countNodeChars(node.childNodes[i]);
        found = true;
        return;
      }
      if (node.nodeType === Node.TEXT_NODE) count += node.nodeValue.length;
      else if (node.nodeType === Node.ELEMENT_NODE) {
        if (node.tagName === 'BR') { if (!node.classList.contains('clyde-code-eol')) count += 1; }
        else for (const ch of node.childNodes) { walk(ch); if (found) return; }
      }
    };
    walk(preEl);
    return found ? count : null;
  }

  function restoreCodeCaret(preEl, targetOffset) {
    if (targetOffset === null || targetOffset === undefined) return;
    let rem = targetOffset;
    const sel = window.getSelection();
    const walk = (node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        const len = node.nodeValue.length;
        if (rem <= len) {
          const r = document.createRange();
          r.setStart(node, Math.max(0, rem));
          r.collapse(true);
          sel.removeAllRanges();
          sel.addRange(r);
          return true;
        }
        rem -= len;
        return false;
      }
      if (node.nodeType === Node.ELEMENT_NODE) {
        if (node.tagName === 'BR' && !node.classList.contains('clyde-code-eol')) {
          if (rem === 0) {
            const r = document.createRange();
            r.setStartBefore(node);
            r.collapse(true);
            sel.removeAllRanges();
            sel.addRange(r);
            return true;
          }
          rem -= 1;
          return false;
        }
        for (const ch of node.childNodes) {
          if (walk(ch)) return true;
        }
      }
      return false;
    };
    if (!walk(preEl)) {
      const r = document.createRange();
      const eol = preEl.querySelector('.clyde-code-eol');
      if (eol) r.setStartBefore(eol);
      else { r.selectNodeContents(preEl); r.collapse(false); }
      r.collapse(true);
      sel.removeAllRanges();
      sel.addRange(r);
    }
  }

  function highlightCodeBlock(preEl) {
    if (!preEl || !preEl.classList.contains('clyde-code-pre')) return;
    const wrap = preEl.closest('.clyde-code-wrap');
    const lang = wrap?.dataset?.lang || 'auto';
    const raw = extractCodeText(preEl);
    const caret = measureCodeCaret(preEl);
    const nextHtml = tokenizeCodeHtml(raw, lang);
    if (preEl.innerHTML !== nextHtml) {
      preEl.innerHTML = nextHtml;
      if (caret !== null) restoreCodeCaret(preEl, caret);
    }
  }

  function hydrateCodeBlocks() {
    writeEditor.querySelectorAll('.clyde-code-wrap').forEach(wrap => {
      const lang = wrap.dataset.lang || 'auto';
      const sel = wrap.querySelector('.clyde-code-lang');
      if (sel) {
        sel.value = lang;
        [...sel.options].forEach(o => { o.selected = (o.value === lang); });
      }
      const pre = wrap.querySelector('.clyde-code-pre');
      if (pre) {
        pre.contentEditable = 'true';
        pre.spellcheck = false;
        highlightCodeBlock(pre);
      }
    });
  }

  function insertCodeBlock(initialLang = 'auto') {
    focusWriteEditor();
    const sel = window.getSelection();
    const curPre = sel?.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement)?.closest('.clyde-code-pre');
    if (curPre) return;

    let sample = '';
    if (sel && !sel.isCollapsed) {
      sample = sel.toString().replace(/\r\n?/g, '\n');
      sel.getRangeAt(0).deleteContents();
    } else {
      sample = 'function hello(name) {\n  return `Bonjour ${name}`;\n}';
    }
    const langs = [['auto','Auto'],['js','JS / TS'],['py','Python'],['cs','C# / Java'],['html','HTML'],['css','CSS'],['sql','SQL'],['bash','Bash / PS'],['json','JSON']];
    const opts = langs.map(([v, l]) => `<option value="${v}"${v === initialLang ? ' selected' : ''}>${l}</option>`).join('');
    const html = `<div class="clyde-code-wrap" data-lang="${initialLang}"><div class="clyde-code-head" contenteditable="false"><select class="clyde-code-lang" title="Langage">${opts}</select><button type="button" class="clyde-code-copy">Copier</button></div><pre class="clyde-code-pre" contenteditable="true" spellcheck="false">${tokenizeCodeHtml(sample, initialLang)}</pre></div><p><br></p>`;

    const blk = sel?.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement)?.closest('h1,h2,h3,p,blockquote');
    if (blk && writeEditor.contains(blk) && !blk.textContent.trim()) {
      const tmp = document.createElement('div');
      tmp.innerHTML = html;
      const frag = document.createDocumentFragment();
      const wrapEl = tmp.firstElementChild;
      while (tmp.firstChild) frag.appendChild(tmp.firstChild);
      blk.replaceWith(frag);
      const pre = wrapEl?.querySelector('.clyde-code-pre');
      if (pre) { pre.focus(); restoreCodeCaret(pre, sample.length); }
    } else {
      document.execCommand('insertHTML', false, html);
      const wraps = writeEditor.querySelectorAll('.clyde-code-wrap');
      const lastPre = wraps[wraps.length - 1]?.querySelector('.clyde-code-pre');
      if (lastPre) { lastPre.focus(); restoreCodeCaret(lastPre, sample.length); }
    }
    hydrateCodeBlocks();
    pushHistorySnapshot(true);
    writeEditor.dispatchEvent(new Event('input'));
  }

  writeEditor.addEventListener('change', (e) => {
    const langSel = e.target.closest?.('.clyde-code-lang');
    if (langSel) {
      const wrap = langSel.closest('.clyde-code-wrap');
      if (wrap) {
        wrap.dataset.lang = langSel.value;
        [...langSel.options].forEach(o => { o.selected = (o.value === langSel.value); });
        const pre = wrap.querySelector('.clyde-code-pre');
        if (pre) {
          highlightCodeBlock(pre);
          pre.focus();
        }
        pushHistorySnapshot(true);
        writeEditor.dispatchEvent(new Event('input'));
      }
    }
  });

  function insertFormulaBox() {
    focusWriteEditor();
    document.execCommand('insertHTML', false, '<div class="clyde-formula-box">E = mc<sup>2</sup></div><p><br></p>');
    pushHistorySnapshot(true);
    writeEditor.dispatchEvent(new Event('input'));
  }

  function insertTableOfContents() {
    const headings = [...writeEditor.querySelectorAll('h1, h2, h3')];
    const itemsHtml = headings.length
      ? headings.map((h, i) => `<div class="clyde-toc-item" data-hidx="${i}" style="padding-left:${h.tagName === 'H1' ? 0 : h.tagName === 'H2' ? 12 : 24}px">• ${escapeHtml(h.textContent)}</div>`).join('')
      : '<div class="clyde-toc-item">Ajoutez des titres (H1, H2, H3) pour générer le sommaire</div>';
    focusWriteEditor();
    document.execCommand('insertHTML', false, `<div class="clyde-toc" contenteditable="false"><div class="clyde-toc-title">Sommaire</div>${itemsHtml}</div><p><br></p>`);
    pushHistorySnapshot(true);
    writeEditor.dispatchEvent(new Event('input'));
  }

  const SLASH_COMMANDS = [
    { label: 'Titre déployable', hint: '▸ Toggle', kw: 'toggle depliable cacher accordeon', run: insertToggleBlock },
    { label: 'Étiquette Définition', hint: '🏷 Survol', kw: 'definition survol glossaire etiquette notion', run: insertDefinitionBlock },
    { label: 'Étiquette colorée', hint: '◈ Tag', kw: 'etiquette tag badge label pill', run: insertInlineTag },
    { label: 'Saut de page', hint: '📄 Page', kw: 'saut page break nouvelle', run: insertPageBreak },
    { label: 'Paysage divisé par 2', hint: '▥ ÷2', kw: 'paysage landscape divise deux moitie', run: () => setQuickOrient('landscape-split') },
    { label: '2 Colonnes', hint: '▥ Layout', kw: 'colonnes layout grid split', run: insertTwoColumns },
    { label: 'Sommaire auto', hint: 'TOC', kw: 'sommaire table matieres toc', run: insertTableOfContents },
    { label: 'Encadré Formule', hint: '∑ Math', kw: 'formule equation math science', run: insertFormulaBox },
    { label: 'Checklist interactive', hint: '☑ Tâche', kw: 'checklist todo tache', run: insertChecklistRow },
    { label: 'Encadré Note', hint: '❝ Callout', kw: 'encadre note callout info', run: insertCalloutBlock },
    { label: 'Titre 1', hint: 'H1', kw: 'titre1 h1 heading', run: () => document.execCommand('formatBlock', false, '<H1>') },
    { label: 'Titre 2', hint: 'H2', kw: 'titre2 h2 heading', run: () => document.execCommand('formatBlock', false, '<H2>') },
    { label: 'Titre ASCII', hint: '███', kw: 'ascii art banner', run: () => openAsciiModal() },
    { label: 'Tableau', hint: '2×2', kw: 'tableau table', run: () => document.getElementById('btnWriteTable').click() },
    { label: 'Insérer une image', hint: '🖼', kw: 'image photo', run: () => triggerImagePicker('write') },
    { label: 'Bloc de code', hint: '</>', kw: 'code pre syntaxe programme', run: () => insertCodeBlock() },
    { label: 'Date du jour', hint: 'Aujourd’hui', kw: 'date jour', run: () => document.execCommand('insertText', false, new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })) },
    { label: 'Séparateur', hint: '—', kw: 'separateur ligne hr', run: () => document.execCommand('insertHorizontalRule', false, null) }
  ];

  function checkSlashTrigger() {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || !sel.isCollapsed) return;
    const range = sel.getRangeAt(0);
    const node = range.startContainer;
    if (node.nodeType !== Node.TEXT_NODE) { slashMenu.classList.remove('open'); return; }
    if (node.parentElement?.closest('pre, code, .clyde-code-pre')) { slashMenu.classList.remove('open'); return; }
    const before = node.textContent.slice(0, range.startOffset);
    const match = before.match(/(?:^|\s)\/([a-zA-Z0-9éèêà]*)$/);
    if (match) {
      const q = match[1].toLowerCase();
      const filtered = SLASH_COMMANDS.filter(c => !q || c.label.toLowerCase().includes(q) || c.kw.includes(q));
      if (!filtered.length) { slashMenu.classList.remove('open'); return; }
      const rect = range.getBoundingClientRect();
      slashMenu.innerHTML = '';
      slashActiveIdx = 0;
      filtered.forEach((cmd, i) => {
        const btn = document.createElement('button');
        btn.className = 'slash-item tactile' + (i === 0 ? ' active' : '');
        btn.innerHTML = `<span>${escapeHtml(cmd.label)}</span><span class="slash-hint">${escapeHtml(cmd.hint)}</span>`;
        btn.addEventListener('click', () => {
          slashMenu.classList.remove('open');
          const delLen = match[1].length + 1;
          const r = document.createRange();
          r.setStart(node, Math.max(0, range.startOffset - delLen));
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
    const sel = window.getSelection();
    const anchorEl = sel?.anchorNode ? (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement) : null;
    const codePre = e.target.closest?.('.clyde-code-pre') || anchorEl?.closest?.('.clyde-code-pre');
    if (codePre) highlightCodeBlock(codePre);
    handleSmartScripts(writeEditor);
    checkSlashTrigger();
    paginatePages();
    updateWriteMetrics();
    const isWordBoundary = e.inputType === 'insertParagraph' || e.inputType === 'insertFromPaste' ||
      (e.data && /[\s.,;!?\n]/.test(e.data));
    pushHistorySnapshot(!!isWordBoundary);
    const item = items.find(i => i.id === activeId);
    if (!item) return;
    item.content = getWriteHtml();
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
    if (node.parentElement && node.parentElement.closest('sub, sup, pre, code, .clyde-code-pre')) return;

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
    const txt = getPages().map(p => p.innerText || '').join(' ').trim();
    const words = txt ? txt.split(/\s+/).length : 0;
    const chars = txt.replace(/\s+/g, '').length;
    document.getElementById('wordCount').textContent = words;
    document.getElementById('charCount').textContent = chars;
    document.getElementById('readTime').textContent = words === 0 ? '0 min' : `${Math.max(1, Math.ceil(words / 220))} min`;
  }

  function updateWriteToolbarState() {
    document.querySelectorAll('#view-write .tb-btn[data-cmd]').forEach(b => {
      const cmd = b.dataset.cmd;
      if (cmd === 'undo' || cmd === 'redo' || cmd === 'removeFormat') return;
      try { b.classList.toggle('active', document.queryCommandState(cmd)); } catch {}
    });
    try {
      const blk = (document.queryCommandValue('formatBlock') || 'p').toUpperCase().replace(/[<>]/g, '');
      const sel = document.getElementById('blockSelect');
      if (sel && [...sel.options].some(o => o.value === blk)) sel.value = blk;
    } catch {}
  }

  writeEditor.addEventListener('keyup', updateWriteToolbarState);
  writeEditor.addEventListener('mouseup', updateWriteToolbarState);

  document.querySelectorAll('#view-write .tb-btn[data-cmd]').forEach(b => {
    b.addEventListener('click', () => {
      const cmd = b.dataset.cmd;
      if (cmd === 'undo') { performUndo(); return; }
      if (cmd === 'redo') { performRedo(); return; }
      focusWriteEditor();
      document.execCommand(cmd, false, null);
      updateWriteToolbarState();
      pushHistorySnapshot(true);
    });
  });
  document.getElementById('blockSelect').addEventListener('change', (e) => {
    focusWriteEditor();
    if (e.target.value === 'PRE') {
      insertCodeBlock();
      return;
    }
    document.execCommand('formatBlock', false, `<${e.target.value}>`);
  });
  document.getElementById('btnWriteChecklist').addEventListener('click', insertChecklistRow);
  document.getElementById('btnWriteToggle').addEventListener('click', insertToggleBlock);
  document.getElementById('btnWriteDef').addEventListener('click', insertDefinitionBlock);
  document.getElementById('btnWriteTag').addEventListener('click', insertInlineTag);
  document.getElementById('btnWriteCols').addEventListener('click', insertTwoColumns);
  document.getElementById('btnWriteCallout').addEventListener('click', insertCalloutBlock);
  document.getElementById('btnWriteCode')?.addEventListener('click', () => insertCodeBlock());
  document.getElementById('btnWriteImage').addEventListener('click', () => triggerImagePicker('write'));
  document.getElementById('btnWriteHr').addEventListener('click', () => { focusWriteEditor(); document.execCommand('insertHorizontalRule', false, null); });
  document.getElementById('btnWriteTable').addEventListener('click', () => {
    focusWriteEditor();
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
      if (node.classList?.contains('clyde-code-wrap')) {
        const lang = node.dataset.lang && node.dataset.lang !== 'auto' ? node.dataset.lang : '';
        const pre = node.querySelector('.clyde-code-pre');
        return `\n\`\`\`${lang}\n${extractCodeText(pre).replace(/\n$/, '')}\n\`\`\`\n\n`;
      }
      if (node.classList?.contains('clyde-code-head')) return '';
      const inner = [...node.childNodes].map(walk).join('');
      const tag = node.tagName;
      if (tag === 'PRE') return `\n\`\`\`\n${extractCodeText(node).replace(/\n$/, '')}\n\`\`\`\n\n`;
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

  document.getElementById('expDocx').addEventListener('click', () => {
    exportPopover.classList.remove('open');
    const pg = getCurrentPageConfig();
    postNative({ action: 'exportDocx', name: writeTitle.value, html: getWriteHtml(), orientation: pg.orient });
  });
  document.getElementById('expClyde').addEventListener('click', () => {
    exportPopover.classList.remove('open');
    postNative({ action: 'saveFile', name: writeTitle.value, content: getWriteHtml(), ext: '.clyde' });
  });
  document.getElementById('expHtml').addEventListener('click', () => {
    exportPopover.classList.remove('open');
    const codeCss = `.clyde-code-wrap{margin:10px 0;border-radius:10px;overflow:hidden;background:#141418;border:1px solid #2e2e36}.clyde-code-head{display:flex;justify-content:space-between;padding:5px 10px;background:#1d1d24;color:#a7a4b5;font-size:11px}.clyde-code-head button{display:none}.clyde-code-head select{background:transparent;border:none;color:inherit}.clyde-code-pre{margin:0;padding:10px 14px;color:#e8e6f0;font-family:Consolas,monospace;font-size:9pt;line-height:1.45;overflow-x:auto}.tok-kw{color:#c084fc}.tok-str{color:#86efac}.tok-num{color:#fb923c}.tok-fn{color:#60a5fa}.tok-type{color:#facc15}.tok-tag{color:#f472b6}.tok-attr{color:#7dd3fc}.tok-prop{color:#38bdf8}.tok-var{color:#fca5a5}.tok-cm{color:#71717a;font-style:italic}.tok-op{color:#a1a1aa}`;
    const standalone = `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><title>${escapeHtml(writeTitle.value)}</title><style>body{font-family:system-ui,sans-serif;max-width:800px;margin:40px auto;line-height:1.35;color:#1c1c1a;padding:0 20px}sub,sup{font-size:.74em}${codeCss}</style></head><body>${getWriteHtml()}</body></html>`;
    postNative({ action: 'saveFile', name: writeTitle.value, content: standalone, ext: '.html' });
  });
  document.getElementById('expMd').addEventListener('click', () => {
    exportPopover.classList.remove('open');
    postNative({ action: 'saveFile', name: writeTitle.value, content: htmlToMarkdown(writeEditor), ext: '.md' });
  });
  document.getElementById('expTxt').addEventListener('click', () => {
    exportPopover.classList.remove('open');
    postNative({ action: 'saveFile', name: writeTitle.value, content: getPages().map(p => p.innerText || '').join('\n\n'), ext: '.txt' });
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
    focusWriteEditor();
    document.execCommand('fontName', false, e.target.value);
    pushHistorySnapshot(true);
  });
  function applyFontSizePt(pt) {
    focusWriteEditor();
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) return;
    if (sel.isCollapsed) {
      const span = document.createElement('span');
      span.style.fontSize = pt;
      span.textContent = '\u200B';
      const range = sel.getRangeAt(0);
      range.insertNode(span);
      const nr = document.createRange();
      nr.setStart(span.firstChild, 1);
      nr.collapse(true);
      sel.removeAllRanges();
      sel.addRange(nr);
    } else {
      document.execCommand('fontSize', false, '7');
      writeEditor.querySelectorAll('font[size="7"]').forEach(f => {
        const s = document.createElement('span');
        s.style.fontSize = pt;
        s.innerHTML = f.innerHTML;
        f.replaceWith(s);
      });
    }
    pushHistorySnapshot(true);
    writeEditor.dispatchEvent(new Event('input'));
  }

  document.getElementById('fontSizeSelect').addEventListener('change', (e) => applyFontSizePt(e.target.value));

  document.getElementById('lineHeightSelect').addEventListener('change', (e) => {
    currentLineHeight = e.target.value;
    const item = items.find(i => i.id === activeId);
    if (item) {
      item.pageConfig = { ...getCurrentPageConfig(), lineHeight: currentLineHeight };
      scheduleSave();
    }
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && sel.rangeCount) {
      const block = (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement)?.closest('p,h1,h2,h3,li,blockquote');
      if (block && writeEditor.contains(block)) block.style.lineHeight = currentLineHeight;
    }
    getPages().forEach(p => { p.style.lineHeight = currentLineHeight; });
    paginatePages();
    pushHistorySnapshot(true);
    showToast(`Interligne ${currentLineHeight}`);
  });

  document.getElementById('paraSpacingSelect').addEventListener('change', (e) => {
    currentParaSpacing = e.target.value;
    const item = items.find(i => i.id === activeId);
    if (item) {
      item.pageConfig = { ...getCurrentPageConfig(), paraSpacing: currentParaSpacing };
      scheduleSave();
    }
    getPages().forEach(p => p.style.setProperty('--para-gap', currentParaSpacing));
    paginatePages();
    showToast('Espacement des paragraphes mis à jour');
  });

  // Link URL Modal
  const linkModal = document.getElementById('linkModal');
  const linkUrlInput = document.getElementById('linkUrlInput');
  let savedLinkRange = null;

  function openLinkModal() {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) { showToast('Sélectionnez d’abord un mot pour ajouter un lien'); return; }
    savedLinkRange = sel.getRangeAt(0).cloneRange();
    linkUrlInput.value = 'https://';
    linkModal.classList.add('open');
    linkUrlInput.focus();
    linkUrlInput.select();
  }

  document.getElementById('btnWriteLink').addEventListener('click', openLinkModal);
  document.getElementById('btnLinkCancel').addEventListener('click', () => linkModal.classList.remove('open'));
  document.getElementById('btnLinkConfirm').addEventListener('click', () => {
    const url = linkUrlInput.value.trim();
    linkModal.classList.remove('open');
    if (url && savedLinkRange) {
      focusWriteEditor();
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(savedLinkRange);
      document.execCommand('createLink', false, url);
      pushHistorySnapshot(true);
      writeEditor.dispatchEvent(new Event('input'));
      showToast('Lien inséré');
    }
    savedLinkRange = null;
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
        focusWriteEditor();
        document.execCommand(colorMode, false, c);
        colorPopover.classList.remove('open');
        writeEditor.dispatchEvent(new Event('input'));
      });
      swatchGrid.appendChild(btn);
    });
    colorPopover.classList.toggle('open');
  }

  customColorInput?.addEventListener('input', (e) => {
    focusWriteEditor();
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

  // --- Page Setup (Format, Orientation, Landscape Split 2, 4 Custom mm Margins) ---
  const pageSetupModal = document.getElementById('pageSetupModal');
  function applyPageConfig(cfg) {
    const c = getCurrentPageConfig(cfg);
    const wantsSplit = c.orient === 'landscape-split';
    const hasSplit = !!writeEditor.querySelector('.clyde-split-divider');
    const layoutSel = document.getElementById('pageLayoutSelect');
    if (layoutSel) layoutSel.value = c.orient || 'portrait';
    const lhSel = document.getElementById('lineHeightSelect');
    if (lhSel) lhSel.value = c.lineHeight || '1.15';
    const psSel = document.getElementById('paraSpacingSelect');
    if (psSel) psSel.value = c.paraSpacing || '0pt';

    if (wantsSplit !== hasSplit) {
      const wasFocused = writeEditor.contains(document.activeElement);
      const pos = wasFocused ? getCaretPosInfo() : null;
      const html = getWriteHtml();
      setWriteHtml(html, c);
      if (pos) restoreCaretPosInfo(pos);
    } else {
      getPages().forEach(p => stylePageEl(p, c));
      paginatePages();
    }
    renderPageRail();
  }
  function setQuickOrient(orient) {
    const cfg = getCurrentPageConfig({ orient });
    const item = items.find(i => i.id === activeId);
    if (item) {
      item.pageConfig = cfg;
      item.content = getWriteHtml();
      scheduleSave();
    }
    applyPageConfig(cfg);
    const label = orient === 'landscape-split' ? 'Paysage (divisé par 2)' : orient === 'landscape' ? 'Paysage' : 'Portrait';
    showToast(`Mise en page : ${label}`);
  }
  document.getElementById('pageLayoutSelect')?.addEventListener('change', (e) => setQuickOrient(e.target.value));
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
    const c = getCurrentPageConfig();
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
    const cfg = getCurrentPageConfig({
      fmt: document.getElementById('pgFormat').value,
      orient: document.getElementById('pgOrient').value,
      mTop: clampM('pgMTop'),
      mBottom: clampM('pgMBottom'),
      mLeft: clampM('pgMLeft'),
      mRight: clampM('pgMRight')
    });
    const item = items.find(i => i.id === activeId);
    if (item) { item.pageConfig = cfg; scheduleSave(); }
    applyPageConfig(cfg);
    pageSetupModal.classList.remove('open');
    const oLabel = cfg.orient === 'landscape-split' ? 'Paysage ÷2' : cfg.orient === 'landscape' ? 'Paysage' : 'Portrait';
    showToast(`Page : ${cfg.fmt.toUpperCase()} · ${oLabel} • ${cfg.mTop}/${cfg.mLeft} mm`);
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
    focusWriteEditor();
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
    let count = 0;
    nodes.forEach(n => {
      if (n.textContent.includes(q)) {
        count += n.textContent.split(q).length - 1;
        n.textContent = n.textContent.split(q).join(r);
      }
    });
    pushHistorySnapshot(true);
    writeEditor.dispatchEvent(new Event('input'));
    showToast(`${count} occurrence${count > 1 ? 's' : ''} remplacée${count > 1 ? 's' : ''}`);
  });

  // --- CLYDESHEET PRO (Powered by sheet.js) ---
  const sheetTitle = document.getElementById('sheetTitle');
  window.ClydeSheet.init({
    save: () => scheduleSave(),
    postNative,
    playSound,
    showToast,
    escapeHtml,
    triggerImagePicker
  });

  function openSheet(item) {
    window.ClydeSheet.open(item);
    switchView('sheet');
  }

  sheetTitle.addEventListener('input', () => {
    const item = items.find(i => i.id === activeId);
    if (item) {
      item.title = sheetTitle.value.trim() || 'Feuille';
      item.updatedAt = Date.now();
      syncSidebarTitle(item.id, item.title);
      postNative({ action: 'setTitle', title: `${item.title} — ClydeSuite` });
      scheduleSave();
    }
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
    if (item) {
      item.title = slideTitle.value.trim() || 'Présentation';
      item.updatedAt = Date.now();
      syncSidebarTitle(item.id, item.title);
      postNative({ action: 'setTitle', title: `${item.title} — ClydeSuite` });
      scheduleSave();
    }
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
  document.getElementById('btnSlidePptx').addEventListener('click', () => {
    const item = items.find(i => i.id === activeId);
    if (!item) return;
    postNative({ action: 'exportPptx', name: slideTitle.value, slides: item.slides || [] });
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
    if (lockMode === 'encrypt') postNative({ action: 'saveEncrypted', name: writeTitle.value, content: getWriteHtml(), password: pwd });
    else if (lockMode === 'decrypt') postNative({ action: 'decryptFile', path: pendingDecryptPath, password: pwd });
  });

  // --- Global Keyboard Shortcuts ---
  document.addEventListener('keydown', (e) => {
    const inWrite = document.getElementById('view-write').classList.contains('active');
    const inSheet = document.getElementById('view-sheet').classList.contains('active');
    const inWritePage = !!document.activeElement?.closest?.('#writeEditor');
    const inCodePre = !!(document.activeElement?.closest?.('.clyde-code-pre') || window.getSelection()?.anchorNode?.parentElement?.closest?.('.clyde-code-pre'));
    const key = e.key.toLowerCase();

    if (e.ctrlKey && e.shiftKey && key === 'k' && inWrite && inWritePage) { e.preventDefault(); openLinkModal(); }
    else if (e.ctrlKey && key === 'k') { e.preventDefault(); openSpotlight(); }
    else if (e.key === 'Escape') {
      spotlightModal.classList.remove('open');
      lockModal.classList.remove('open');
      renameModal.classList.remove('open');
      pageSetupModal.classList.remove('open');
      asciiModal.classList.remove('open');
      settingsModal.classList.remove('open');
      defModal.classList.remove('open');
      linkModal?.classList.remove('open');
      document.getElementById('chartModal')?.classList.remove('open');
      document.getElementById('condModal')?.classList.remove('open');
      collabModal?.classList.remove('open');
      ctxMenu.classList.remove('open');
      slashMenu.classList.remove('open');
      hideImgFloatBar();
    } else if (e.ctrlKey && key === 'z' && inSheet) {
      e.preventDefault(); window.ClydeSheet.undo();
    } else if (e.ctrlKey && key === 'y' && inSheet) {
      e.preventDefault(); window.ClydeSheet.redo();
    } else if (e.ctrlKey && key === 'z' && inWrite && inWritePage) {
      e.preventDefault();
      if (e.shiftKey) performRedo();
      else performUndo();
    } else if (e.ctrlKey && key === 'y' && inWrite && inWritePage) {
      e.preventDefault();
      performRedo();
    } else if (e.ctrlKey && e.shiftKey && key === 's' && inWrite && inWritePage && !inCodePre) {
      e.preventDefault(); document.execCommand('strikeThrough'); updateWriteToolbarState(); pushHistorySnapshot(true);
    } else if (e.ctrlKey && e.shiftKey && key === 'l' && inWrite && inWritePage && !inCodePre) {
      e.preventDefault(); document.execCommand('insertUnorderedList'); updateWriteToolbarState(); pushHistorySnapshot(true);
    } else if (e.ctrlKey && key === 'b' && inWrite && inWritePage && !inCodePre) {
      e.preventDefault(); document.execCommand('bold'); updateWriteToolbarState(); pushHistorySnapshot(true);
    } else if (e.ctrlKey && key === 'i' && inWrite && inWritePage && !inCodePre) {
      e.preventDefault(); document.execCommand('italic'); updateWriteToolbarState(); pushHistorySnapshot(true);
    } else if (e.ctrlKey && key === 'u' && inWrite && inWritePage && !inCodePre) {
      e.preventDefault(); document.execCommand('underline'); updateWriteToolbarState(); pushHistorySnapshot(true);
    } else if (e.ctrlKey && key === 'l' && inWrite && inWritePage && !inCodePre) {
      e.preventDefault(); document.execCommand('justifyLeft'); updateWriteToolbarState(); pushHistorySnapshot(true);
    } else if (e.ctrlKey && key === 'e' && inWrite && inWritePage && !inCodePre) {
      e.preventDefault(); document.execCommand('justifyCenter'); updateWriteToolbarState(); pushHistorySnapshot(true);
    } else if (e.ctrlKey && key === 'r' && inWrite && inWritePage && !inCodePre) {
      e.preventDefault(); document.execCommand('justifyRight'); updateWriteToolbarState(); pushHistorySnapshot(true);
    } else if (e.ctrlKey && key === 'j' && inWrite && inWritePage && !inCodePre) {
      e.preventDefault(); document.execCommand('justifyFull'); updateWriteToolbarState(); pushHistorySnapshot(true);
    } else if (e.ctrlKey && ['1', '2', '3', '0'].includes(e.key) && inWrite && inWritePage && !inCodePre) {
      e.preventDefault();
      const tag = e.key === '0' ? '<P>' : `<H${e.key}>`;
      document.execCommand('formatBlock', false, tag);
      updateWriteToolbarState();
      pushHistorySnapshot(true);
    } else if (e.ctrlKey && (e.key === ']' || e.key === '[') && inWrite && inWritePage && !inCodePre) {
      e.preventDefault();
      const sel = document.getElementById('fontSizeSelect');
      const nextIdx = Math.max(0, Math.min(sel.options.length - 1, sel.selectedIndex + (e.key === ']' ? 1 : -1)));
      sel.selectedIndex = nextIdx;
      applyFontSizePt(sel.value);
    } else if (e.ctrlKey && e.key === ' ' && inWrite && inWritePage && !inCodePre) {
      e.preventDefault(); document.execCommand('removeFormat'); updateWriteToolbarState(); pushHistorySnapshot(true);
    } else if (e.ctrlKey && key === 'h' && inWrite) {
      e.preventDefault();
      findBar.classList.remove('hidden');
      document.getElementById('replaceInput').focus();
    } else if (e.ctrlKey && key === 's' && inWrite) {
      e.preventDefault(); postNative({ action: 'saveFile', name: writeTitle.value, content: getWriteHtml(), ext: '.clyde' });
    } else if (e.ctrlKey && key === 'p' && inWrite) {
      e.preventDefault(); document.getElementById('btnWritePdf').click();
    } else if (e.ctrlKey && e.key === 'PageDown' && inWrite) {
      e.preventDefault();
      const pages = getPages();
      const idx = Math.min(pages.length - 1, pages.indexOf(getActivePage()) + 1);
      getSheetOfPage(pages[idx])?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      if (pages[idx]) placeCaretAtStart(pages[idx]);
    } else if (e.ctrlKey && e.key === 'PageUp' && inWrite) {
      e.preventDefault();
      const pages = getPages();
      const idx = Math.max(0, pages.indexOf(getActivePage()) - 1);
      getSheetOfPage(pages[idx])?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      if (pages[idx]) placeCaretAtStart(pages[idx]);
    } else if (e.ctrlKey && e.key === 'Home' && inWrite) {
      e.preventDefault();
      const first = getPages()[0];
      getSheetOfPage(first)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      if (first) placeCaretAtStart(first);
    } else if (e.ctrlKey && e.key === 'End' && inWrite) {
      e.preventDefault();
      const pages = getPages();
      const last = pages[pages.length - 1];
      getSheetOfPage(last)?.scrollIntoView({ behavior: 'smooth', block: 'end' });
      if (last) placeCaretAtEnd(last);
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
