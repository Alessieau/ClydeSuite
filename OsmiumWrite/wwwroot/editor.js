(() => {
  const editor = document.getElementById('editor');
  const docTitleInput = document.getElementById('docTitle');
  const saveBadge = document.getElementById('saveBadge');
  const docListEl = document.getElementById('docList');
  const docSearchEl = document.getElementById('docSearch');
  const docCountLabel = document.getElementById('docCountLabel');
  const wordCountEl = document.getElementById('wordCount');
  const charCountEl = document.getElementById('charCount');
  const readTimeEl = document.getElementById('readTime');
  const blockSelect = document.getElementById('blockSelect');
  const findBar = document.getElementById('findBar');
  const findInput = document.getElementById('findInput');
  const replaceInput = document.getElementById('replaceInput');

  const STORAGE_KEY = 'osmiumwrite_docs_v1';
  let docs = [];
  let activeDocId = null;
  let currentFilter = 'all';
  let saveTimer = null;

  // --- Native WebView2 Bridge ---
  function postNative(payload) {
    if (window.chrome && window.chrome.webview) {
      window.chrome.webview.postMessage(payload);
    }
  }

  if (window.chrome && window.chrome.webview) {
    window.chrome.webview.addEventListener('message', (event) => {
      const msg = event.data;
      if (!msg || !msg.action) return;

      if (msg.action === 'fileOpened') {
        const newDoc = {
          id: 'doc_' + Date.now(),
          title: msg.name || 'Document importé',
          content: msg.ext === '.txt' ? `<p>${escapeHtml(msg.content).replace(/\n/g, '</p><p>')}</p>` : msg.content,
          updatedAt: Date.now(),
          pinned: false
        };
        docs.unshift(newDoc);
        loadDoc(newDoc.id);
        persistDocs();
        renderDocList();
      } else if (msg.action === 'fileSaved') {
        if (msg.name) {
          docTitleInput.value = msg.name;
          updateActiveDocMeta();
        }
        setSaveState('Enregistré');
      } else if (msg.action === 'pdfExported') {
        setSaveState(msg.success ? 'PDF exporté' : 'Échec PDF');
      }
    });
  }

  function escapeHtml(str) {
    return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  // --- Document Management ---
  function initDocs() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) docs = JSON.parse(raw);
    } catch { docs = []; }

    if (!docs.length) {
      docs = [{
        id: 'doc_welcome',
        title: 'Bienvenue dans Osmium Write',
        content: editor.innerHTML,
        updatedAt: Date.now(),
        pinned: true
      }];
    }
    loadDoc(docs[0].id);
    renderDocList();
  }

  function persistDocs() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(docs));
  }

  function loadDoc(id) {
    const doc = docs.find(d => d.id === id);
    if (!doc) return;
    activeDocId = doc.id;
    docTitleInput.value = doc.title;
    editor.innerHTML = doc.content;
    postNative({ action: 'setTitle', title: `${doc.title} — Osmium Write` });
    updateMetrics();
    renderDocList();
    setSaveState('Enregistré');
  }

  function updateActiveDocMeta() {
    const doc = docs.find(d => d.id === activeDocId);
    if (!doc) return;
    doc.title = docTitleInput.value.trim() || 'Document sans titre';
    doc.content = editor.innerHTML;
    doc.updatedAt = Date.now();
    postNative({ action: 'setTitle', title: `${doc.title} — Osmium Write` });
  }

  function scheduleAutoSave() {
    setSaveState('Modifications...');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      updateActiveDocMeta();
      persistDocs();
      renderDocList();
      setSaveState('Enregistré');
    }, 400);
  }

  function setSaveState(text) {
    saveBadge.textContent = text;
  }

  function renderDocList() {
    const query = docSearchEl.value.trim().toLowerCase();
    let filtered = docs.filter(d => d.title.toLowerCase().includes(query));
    if (currentFilter === 'pinned') filtered = filtered.filter(d => d.pinned);
    if (currentFilter === 'recent') filtered = [...filtered].sort((a, b) => b.updatedAt - a.updatedAt);

    docListEl.innerHTML = '';
    filtered.forEach(doc => {
      const card = document.createElement('div');
      card.className = 'doc-card' + (doc.id === activeDocId ? ' active' : '');
      const words = countWords(stripHtml(doc.content));
      card.innerHTML = `
        <div class="doc-card-info">
          <div class="doc-card-title">${escapeHtml(doc.title)}</div>
          <div class="doc-card-meta">${words} mots</div>
        </div>
        <button class="doc-pin-btn ${doc.pinned ? 'pinned' : ''}" title="Épingler">★</button>
      `;
      card.addEventListener('click', (e) => {
        if (e.target.classList.contains('doc-pin-btn')) {
          doc.pinned = !doc.pinned;
          persistDocs();
          renderDocList();
          return;
        }
        loadDoc(doc.id);
      });
      docListEl.appendChild(card);
    });

    docCountLabel.textContent = `${docs.length} document${docs.length > 1 ? 's' : ''}`;
  }

  // --- Metrics ---
  function stripHtml(html) {
    const tmp = document.createElement('div');
    tmp.innerHTML = html;
    return tmp.textContent || tmp.innerText || '';
  }

  function countWords(text) {
    const trimmed = text.trim();
    if (!trimmed) return 0;
    return trimmed.split(/\s+/).length;
  }

  function updateMetrics() {
    const text = editor.innerText || '';
    const words = countWords(text);
    const chars = text.replace(/\n/g, '').length;
    const mins = Math.max(1, Math.ceil(words / 220));
    wordCountEl.textContent = words;
    charCountEl.textContent = chars;
    readTimeEl.textContent = words === 0 ? '0 min' : `${mins} min`;
  }

  // --- Smart Subscript (_2, _{10}) & Superscript (^2, ^{n+1}) Engine ---
  editor.addEventListener('input', () => {
    handleSmartScripts();
    updateMetrics();
    scheduleAutoSave();
  });

  function handleSmartScripts() {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || !sel.isCollapsed) return;
    const range = sel.getRangeAt(0);
    const node = range.startContainer;
    if (node.nodeType !== Node.TEXT_NODE) return;

    // Avoid nesting inside existing sub/sup
    if (node.parentElement && (node.parentElement.closest('sub') || node.parentElement.closest('sup'))) {
      return;
    }

    const text = node.textContent;
    const offset = range.startOffset;
    const before = text.slice(0, offset);

    // 1. Braced syntax: _{...} or ^{...}
    const bracedMatch = before.match(/([_^])\{([^}]+)\}$/);
    if (bracedMatch) {
      const tag = bracedMatch[1] === '_' ? 'sub' : 'sup';
      const inner = bracedMatch[2];
      replaceWithScriptTag(node, offset - bracedMatch[0].length, offset, tag, inner, false);
      return;
    }

    // 2. Simple syntax triggered by space or punctuation: e.g. "H_2 " or "x^2 "
    const simpleMatch = before.match(/([_^])([A-Za-z0-9+\-]+)([\s.,;!?)])$/);
    if (simpleMatch) {
      const tag = simpleMatch[1] === '_' ? 'sub' : 'sup';
      const inner = simpleMatch[2];
      const trailing = simpleMatch[3];
      replaceWithScriptTag(node, offset - simpleMatch[0].length, offset, tag, inner, trailing);
    }
  }

  function replaceWithScriptTag(textNode, start, end, tagName, innerText, trailingChar) {
    const fullText = textNode.textContent;
    const prefix = fullText.slice(0, start);
    const suffix = fullText.slice(end);

    const parent = textNode.parentNode;
    const frag = document.createDocumentFragment();

    if (prefix) frag.appendChild(document.createTextNode(prefix));

    const scriptEl = document.createElement(tagName);
    scriptEl.textContent = innerText;
    frag.appendChild(scriptEl);

    const afterText = (trailingChar || '') + suffix;
    const afterNode = document.createTextNode(afterText || '\u200B');
    frag.appendChild(afterNode);

    parent.replaceChild(frag, textNode);

    // Place caret right after the trailing char (or zero-width space)
    const sel = window.getSelection();
    const newRange = document.createRange();
    const caretPos = trailingChar ? trailingChar.length : 1;
    newRange.setStart(afterNode, Math.min(caretPos, afterNode.length));
    newRange.collapse(true);
    sel.removeAllRanges();
    sel.addRange(newRange);
  }

  // --- Toolbar Commands ---
  document.querySelectorAll('.tb-btn[data-cmd]').forEach(btn => {
    btn.addEventListener('click', () => {
      const cmd = btn.getAttribute('data-cmd');
      editor.focus();
      document.execCommand(cmd, false, null);
      updateToolbarState();
      scheduleAutoSave();
    });
  });

  blockSelect.addEventListener('change', () => {
    editor.focus();
    document.execCommand('formatBlock', false, `<${blockSelect.value}>`);
    scheduleAutoSave();
  });

  document.getElementById('btnInsertHr').addEventListener('click', () => {
    editor.focus();
    document.execCommand('insertHorizontalRule', false, null);
    scheduleAutoSave();
  });

  document.getElementById('btnInsertTable').addEventListener('click', () => {
    editor.focus();
    const tableHtml = `
      <table>
        <thead><tr><th>Colonne 1</th><th>Colonne 2</th><th>Colonne 3</th></tr></thead>
        <tbody><tr><td>Donnée 1</td><td>Donnée 2</td><td>Donnée 3</td></tr></tbody>
      </table><p><br></p>`;
    document.execCommand('insertHTML', false, tableHtml);
    scheduleAutoSave();
  });

  function updateToolbarState() {
    document.querySelectorAll('.tb-btn[data-cmd]').forEach(btn => {
      const cmd = btn.getAttribute('data-cmd');
      try {
        btn.classList.toggle('active', document.queryCommandState(cmd));
      } catch { /* ignore */ }
    });
  }

  editor.addEventListener('keyup', updateToolbarState);
  editor.addEventListener('mouseup', updateToolbarState);

  // --- Keyboard Shortcuts ---
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey && e.key === ',') {
      e.preventDefault();
      document.execCommand('subscript', false, null);
      updateToolbarState();
    } else if (e.ctrlKey && e.key === '.') {
      e.preventDefault();
      document.execCommand('superscript', false, null);
      updateToolbarState();
    } else if (e.ctrlKey && e.key.toLowerCase() === 's') {
      e.preventDefault();
      triggerSave(e.shiftKey);
    } else if (e.ctrlKey && e.key.toLowerCase() === 'o') {
      e.preventDefault();
      postNative({ action: 'openFile' });
    } else if (e.ctrlKey && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      findBar.classList.remove('hidden');
      findInput.focus();
    } else if (e.key === 'F11') {
      e.preventDefault();
      document.getElementById('sidebar').classList.toggle('collapsed');
    }
  });

  // --- Topbar & Sidebar Actions ---
  document.getElementById('btnToggleSidebar').addEventListener('click', () => {
    document.getElementById('sidebar').classList.toggle('collapsed');
  });

  document.getElementById('btnFocusMode').addEventListener('click', () => {
    document.getElementById('sidebar').classList.toggle('collapsed');
  });

  document.getElementById('btnNewDoc').addEventListener('click', () => {
    const newDoc = {
      id: 'doc_' + Date.now(),
      title: 'Nouveau document',
      content: '<p></p>',
      updatedAt: Date.now(),
      pinned: false
    };
    docs.unshift(newDoc);
    loadDoc(newDoc.id);
    persistDocs();
    renderDocList();
    editor.focus();
  });

  document.getElementById('btnOpen').addEventListener('click', () => postNative({ action: 'openFile' }));
  document.getElementById('btnSave').addEventListener('click', () => triggerSave(false));
  document.getElementById('btnExportPdf').addEventListener('click', () => {
    postNative({ action: 'exportPdf', name: docTitleInput.value.trim() || 'Document' });
  });

  function triggerSave(saveAs) {
    updateActiveDocMeta();
    persistDocs();
    postNative({
      action: 'saveFile',
      name: docTitleInput.value.trim() || 'Document',
      content: editor.innerHTML,
      saveAs: !!saveAs
    });
  }

  document.getElementById('btnPaperTheme').addEventListener('click', () => {
    document.body.classList.toggle('paper-light');
    const isLight = document.body.classList.contains('paper-light');
    document.getElementById('paperThemeLabel').textContent = isLight ? 'Papier Clair' : 'Claude Terracotta';
  });

  docTitleInput.addEventListener('input', scheduleAutoSave);
  docSearchEl.addEventListener('input', renderDocList);

  document.querySelectorAll('.tab-pill').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.tab-pill').forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      currentFilter = tab.getAttribute('data-filter');
      renderDocList();
    });
  });

  // --- Find & Replace ---
  document.getElementById('btnFind').addEventListener('click', () => {
    findBar.classList.toggle('hidden');
    if (!findBar.classList.contains('hidden')) findInput.focus();
  });

  document.getElementById('btnCloseFind').addEventListener('click', () => {
    findBar.classList.add('hidden');
  });

  document.getElementById('btnFindNext').addEventListener('click', () => {
    if (findInput.value) window.find(findInput.value, false, false, true);
  });

  document.getElementById('btnReplaceOne').addEventListener('click', () => {
    const sel = window.getSelection();
    if (sel && sel.toString() === findInput.value) {
      document.execCommand('insertText', false, replaceInput.value);
      scheduleAutoSave();
    } else if (findInput.value) {
      window.find(findInput.value, false, false, true);
    }
  });

  document.getElementById('btnReplaceAll').addEventListener('click', () => {
    if (!findInput.value) return;
    const regex = new RegExp(findInput.value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g');
    editor.innerHTML = editor.innerHTML.replace(regex, escapeHtml(replaceInput.value));
    scheduleAutoSave();
  });

  initDocs();
})();
