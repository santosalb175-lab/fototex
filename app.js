/* FotoTeX: converte fotos em LaTeX chamando a API do Claude direto do navegador, com a chave guardada no aparelho. */
(function (root) {
  'use strict';

  var API_URL = 'https://api.anthropic.com/v1/messages';
  var MAX_SIDE = 1568;
  var MAX_PHOTOS = 8;
  var MAX_TOKENS = 8192;

  var CONTEUDO = {
    auto: 'material de estudo (texto, equações, tabelas e figuras)',
    manus: 'anotações manuscritas de caderno',
    lousa: 'uma lousa ou quadro',
    livro: 'páginas impressas de livro ou apostila',
    lista: 'uma lista de exercícios'
  };

  /* ---------- lógica pura (testada em Node) ---------- */

  function makeSSEParser(onEvent) {
    var buf = '';
    return {
      push: function (chunk) {
        buf = (buf + chunk).replace(/\r\n/g, '\n');
        var idx;
        while ((idx = buf.indexOf('\n\n')) !== -1) {
          var block = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          var data = block.split('\n')
            .filter(function (l) { return l.indexOf('data:') === 0; })
            .map(function (l) { return l.slice(5).replace(/^ /, ''); })
            .join('\n');
          if (!data) continue;
          var obj;
          try { obj = JSON.parse(data); } catch (e) { continue; }
          onEvent(obj);
        }
      }
    };
  }

  // Atualiza o estado com um evento do stream. Devolve true quando chegou texto novo.
  function handleEvent(state, ev) {
    if (ev.type === 'content_block_delta' && ev.delta && ev.delta.type === 'text_delta') {
      state.text += ev.delta.text;
      return true;
    }
    if (ev.type === 'message_delta' && ev.delta && ev.delta.stop_reason) {
      state.stop = ev.delta.stop_reason;
    }
    if (ev.type === 'error') {
      state.error = ev.error || { message: 'erro no stream' };
    }
    return false;
  }

  function clean(t) {
    return String(t || '')
      .replace(/^\s*```(?:latex|tex)?[ \t]*\n?/i, '')
      .replace(/\n?```\s*$/, '')
      .replace(/^\s+/, '');
  }

  function ensureDocument(src) {
    if (/\\documentclass/.test(src)) return src;
    return String.raw`\documentclass[12pt,a4paper]{article}
\usepackage[utf8]{inputenc}
\usepackage[T1]{fontenc}
\usepackage[brazil]{babel}
\usepackage{amsmath,amssymb,siunitx,booktabs,graphicx,tikz}
\usepackage[margin=2.5cm]{geometry}
\begin{document}
` + src.replace(/\s+$/, '') + String.raw`
\end{document}
`;
  }

  function buildPrompt(o) {
    var saida = o.modo === 'doc'
      ? String.raw`Entregue um documento completo e compilável: \documentclass[12pt,a4paper]{article}, preâmbulo com \usepackage[utf8]{inputenc}, \usepackage[T1]{fontenc}, \usepackage[brazil]{babel}, amsmath, amssymb, siunitx, booktabs, graphicx, tikz e geometry, e o conteúdo entre \begin{document} e \end{document}.`
      : String.raw`Entregue apenas o corpo, sem \documentclass e sem preâmbulo, pronto para colar num documento que já carrega amsmath, amssymb, siunitx, booktabs, graphicx e tikz.`;
    var extra = (o.extra || '').trim();
    return String.raw`Você é um transcritor especializado em LaTeX. As imagens anexas mostram ${CONTEUDO[o.conteudo] || CONTEUDO.auto}, na ordem das páginas.

Converta TODO o conteúdo visível em código LaTeX que compile.

Regras:
- Transcreva com fidelidade. Não resolva, não corrija e não complete nada. Se o original tiver um erro, mantenha-o e acrescente o comentário % NOTA: ...
- Escreva o texto no idioma em que ele aparece na imagem, normalmente português do Brasil.
- Equações em ambientes amsmath (equation, align, gather). Vetores com \vec, unidades com siunitx (\SI, \si) ou \mathrm.
- Tabelas com tabular e booktabs.
- Listas e questões com enumerate ou itemize, preservando a numeração e as letras das alternativas.
- Figuras e gráficos: nunca invente dados. Se forem simples, reproduza com TikZ ou pgfplots. Caso contrário, escreva um comentário % FIGURA: descrição e um \fbox com a legenda.
- Leitura incerta ou trecho ilegível: escreva a melhor leitura e termine a linha com % ??
- Com mais de uma imagem, separe as páginas com a linha % --- página N ---

${saida}
${extra ? 'Instruções adicionais da pessoa: ' + extra + '\n' : ''}
Responda somente com o código LaTeX, sem cercas de markdown e sem nenhum texto fora do código.`;
  }

  function friendlyError(e) {
    if (e && e.name === 'AbortError') return null;
    if (e && e.kind === 'http') {
      var msg = e.body && e.body.error && e.body.error.message ? String(e.body.error.message) : '';
      switch (e.status) {
        case 401: return 'Chave da API inválida. Confira em Configurar.';
        case 403: return 'Esta chave não tem permissão para usar este modelo.';
        case 404: return 'Modelo não encontrado para esta chave. Escolha outra precisão.';
        case 413: return 'As imagens ficaram grandes demais. Envie menos fotos ou recortes.';
        case 429: return 'Limite de uso da API atingido. Espere um pouco e tente de novo.';
        case 400:
          if (/credit balance/i.test(msg)) return 'Sem crédito na conta da API. Adicione créditos em console.anthropic.com.';
          return 'A API recusou o pedido' + (msg ? ': ' + msg : '.');
        default:
          if (e.status >= 500) return 'O Claude está sobrecarregado agora. Tente de novo em instantes.';
          return 'Erro ' + e.status + (msg ? ': ' + msg : '.');
      }
    }
    if (e && e.kind === 'stream') {
      var m = e.error && e.error.message ? e.error.message : '';
      return 'A resposta foi interrompida' + (m ? ': ' + m : '.');
    }
    if (e && e.kind === 'image') return 'Não consegui abrir uma das imagens. Use JPEG, PNG ou WebP.';
    if (e instanceof TypeError) return 'Sem conexão com a API. Verifique a internet.';
    return 'Falha inesperada. Tente de novo.';
  }

  var api = {
    makeSSEParser: makeSSEParser, handleEvent: handleEvent, clean: clean,
    ensureDocument: ensureDocument, buildPrompt: buildPrompt, friendlyError: friendlyError
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof document === 'undefined') return;

  /* ---------- interface ---------- */

  var $ = function (id) { return document.getElementById(id); };
  var els = {
    cfg: $('cfg'), settings: $('settings'), key: $('key'), keyinfo: $('keyinfo'), savekey: $('savekey'), delkey: $('delkey'),
    btnCam: $('btn-cam'), btnGal: $('btn-gal'), cam: $('cam'), gal: $('gal'), pick: $('pick'), thumbs: $('thumbs'),
    go: $('go'), stop: $('stop'), clear: $('clear'), out: $('out'), msg: $('msg'), count: $('count'), status: $('status'),
    notice: $('notice'), copy: $('copy'), overleaf: $('overleaf'), dl: $('dl'), share: $('share'), badge: $('badge'),
    conteudo: $('conteudo'), model: $('model'), extra: $('extra'), install: $('install'), iosHint: $('iosHint')
  };
  var files = [];
  var nextId = 1;
  var ctl = null;
  var busy = false;

  function lsGet(k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }
  function lsSet(k, v) { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); } catch (e) {} }
  function getKey() { return lsGet('fototex.key'); }

  function setStatus(text, kind) {
    els.msg.textContent = text;
    els.status.className = 'status' + (kind ? ' ' + kind : '');
  }
  function showNotice(text) { els.notice.textContent = text || ''; els.notice.hidden = !text; }
  function updateCount() {
    var v = els.out.value;
    els.count.textContent = v ? v.split('\n').length + ' linhas · ' + v.length + ' caracteres' : '';
  }
  function refresh() {
    var has = !!els.out.value;
    els.go.disabled = busy || files.length === 0;
    els.go.textContent = busy ? 'Convertendo…' : 'Converter para LaTeX';
    els.stop.hidden = !busy;
    els.clear.disabled = busy || files.length === 0;
    els.copy.disabled = !has; els.overleaf.disabled = !has; els.dl.disabled = !has; els.share.disabled = !has;
  }

  /* chave */
  function toggleSettings(open) {
    var show = typeof open === 'boolean' ? open : els.settings.hidden;
    els.settings.hidden = !show;
    els.cfg.setAttribute('aria-expanded', String(show));
    if (show) els.key.focus();
  }
  function renderKeyInfo() {
    var k = getKey();
    els.keyinfo.textContent = k ? 'Chave salva neste aparelho (termina em ' + k.slice(-4) + '). Cole outra para substituir.' : 'Nenhuma chave salva.';
    els.key.value = '';
  }
  els.cfg.addEventListener('click', function () { toggleSettings(); });
  els.savekey.addEventListener('click', function () {
    var v = els.key.value.trim();
    if (!v) { setStatus('Cole a chave no campo antes de salvar.', 'err'); return; }
    if (v.indexOf('sk-') !== 0) { setStatus('A chave deve começar com sk-. Confira o que foi colado.', 'err'); return; }
    lsSet('fototex.key', v);
    renderKeyInfo(); showNotice(''); toggleSettings(false);
    setStatus('Chave salva. Pronto para receber fotos.', 'ok');
  });
  els.delkey.addEventListener('click', function () {
    lsSet('fototex.key', '');
    renderKeyInfo();
    setStatus('Chave removida deste aparelho.');
  });
  els.model.value = lsGet('fototex.model') || els.model.value;
  els.model.addEventListener('change', function () { lsSet('fototex.model', els.model.value); });

  /* fotos */
  function renderThumbs() {
    els.thumbs.textContent = '';
    files.forEach(function (f, i) {
      var fig = document.createElement('figure');
      fig.className = 'thumb';
      var img = document.createElement('img');
      img.src = f.url; img.alt = 'Página ' + (i + 1);
      var cap = document.createElement('figcaption');
      cap.textContent = (i + 1) + ' · ' + f.file.name;
      var rm = document.createElement('button');
      rm.type = 'button'; rm.textContent = '×';
      rm.setAttribute('aria-label', 'Remover foto ' + (i + 1));
      rm.addEventListener('click', function () {
        if (busy) return;
        URL.revokeObjectURL(f.url);
        files = files.filter(function (x) { return x.id !== f.id; });
        renderThumbs();
      });
      fig.appendChild(img); fig.appendChild(rm); fig.appendChild(cap);
      els.thumbs.appendChild(fig);
    });
    refresh();
  }
  function addFiles(list) {
    var arr = Array.prototype.slice.call(list || []);
    var bad = 0, over = 0;
    arr.forEach(function (file) {
      if (!/^image\//.test(file.type)) { bad++; return; }
      if (files.length >= MAX_PHOTOS) { over++; return; }
      files.push({ id: nextId++, file: file, url: URL.createObjectURL(file) });
    });
    renderThumbs();
    if (bad) setStatus('Só imagens são aceitas.', 'err');
    else if (over) setStatus('Limite de ' + MAX_PHOTOS + ' fotos por conversão.', 'err');
    else if (arr.length) setStatus(files.length + (files.length === 1 ? ' foto pronta.' : ' fotos prontas, lidas na ordem mostrada.'));
  }
  els.btnCam.addEventListener('click', function () { els.cam.click(); });
  els.btnGal.addEventListener('click', function () { els.gal.click(); });
  els.cam.addEventListener('change', function () { addFiles(els.cam.files); els.cam.value = ''; });
  els.gal.addEventListener('change', function () { addFiles(els.gal.files); els.gal.value = ''; });
  ['dragenter', 'dragover'].forEach(function (ev) {
    els.pick.addEventListener(ev, function (e) { e.preventDefault(); els.pick.classList.add('drop-over'); });
  });
  ['dragleave', 'drop'].forEach(function (ev) {
    els.pick.addEventListener(ev, function (e) { e.preventDefault(); els.pick.classList.remove('drop-over'); });
  });
  els.pick.addEventListener('drop', function (e) { addFiles(e.dataTransfer && e.dataTransfer.files); });
  document.addEventListener('paste', function (e) {
    var fl = e.clipboardData && e.clipboardData.files;
    if (fl && fl.length) { e.preventDefault(); addFiles(fl); }
  });
  els.clear.addEventListener('click', function () {
    files.forEach(function (f) { URL.revokeObjectURL(f.url); });
    files = []; renderThumbs();
    setStatus('Pronto para receber fotos.');
  });

  /* imagem -> JPEG reduzido, em base64 */
  function loadViaImg(file) {
    return new Promise(function (res, rej) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () { URL.revokeObjectURL(url); res(img); };
      img.onerror = function () { URL.revokeObjectURL(url); rej({ kind: 'image' }); };
      img.src = url;
    });
  }
  async function toJpegBase64(file) {
    var bmp;
    try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
    catch (e) { bmp = await loadViaImg(file); }
    var w = bmp.naturalWidth || bmp.width, h = bmp.naturalHeight || bmp.height;
    if (!w || !h) throw { kind: 'image' };
    var s = Math.min(1, MAX_SIDE / Math.max(w, h));
    var cw = Math.max(1, Math.round(w * s)), ch = Math.max(1, Math.round(h * s));
    var c = document.createElement('canvas');
    c.width = cw; c.height = ch;
    var ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cw, ch);
    ctx.drawImage(bmp, 0, 0, cw, ch);
    if (bmp.close) bmp.close();
    return c.toDataURL('image/jpeg', 0.9).split(',')[1];
  }

  /* chamada à API com streaming */
  async function streamMessage(o) {
    var resp = await fetch(API_URL, {
      method: 'POST',
      signal: o.signal,
      headers: {
        'content-type': 'application/json',
        'x-api-key': o.key,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true'
      },
      body: JSON.stringify({
        model: o.model, max_tokens: MAX_TOKENS, stream: true,
        messages: [{ role: 'user', content: o.content }]
      })
    });
    if (!resp.ok) {
      var body = null;
      try { body = await resp.json(); } catch (e) {}
      throw { kind: 'http', status: resp.status, body: body };
    }
    var state = { text: '', stop: null, error: null };
    var dec = new TextDecoder();
    var parser = makeSSEParser(function (ev) { if (handleEvent(state, ev)) o.onText(state.text); });
    var reader = resp.body.getReader();
    for (;;) {
      var r = await reader.read();
      if (r.done) break;
      parser.push(dec.decode(r.value, { stream: true }));
      if (state.error) break;
    }
    if (state.error) throw { kind: 'stream', error: state.error, partial: state.text };
    return state;
  }

  async function convert() {
    if (busy || !files.length) return;
    var key = getKey();
    if (!key) {
      showNotice('Cole sua chave da API em Configurar para converter.');
      toggleSettings(true);
      return;
    }
    busy = true;
    ctl = new AbortController();
    els.out.readOnly = true;
    els.badge.hidden = true;
    els.out.value = '';
    updateCount(); refresh();
    var started = Date.now();
    try {
      setStatus('Preparando as imagens…');
      var content = [];
      for (var i = 0; i < files.length; i++) {
        var data = await toJpegBase64(files[i].file);
        content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: data } });
      }
      content.push({
        type: 'text',
        text: buildPrompt({
          modo: document.querySelector('input[name="modo"]:checked').value,
          conteudo: els.conteudo.value,
          extra: els.extra.value
        })
      });
      setStatus('Lendo as imagens…');
      var res = await streamMessage({
        key: key, model: els.model.value, content: content, signal: ctl.signal,
        onText: function (text) {
          els.out.value = clean(text);
          els.out.scrollTop = els.out.scrollHeight;
          setStatus('Escrevendo o código…');
          updateCount();
        }
      });
      els.out.value = clean(res.text);
      var secs = Math.round((Date.now() - started) / 1000);
      if (res.stop === 'max_tokens') setStatus('Resposta cortada pelo limite de tamanho. Envie menos páginas por vez.', 'err');
      else setStatus('Pronto em ' + secs + ' s. Confira contra a foto.', 'ok');
    } catch (e) {
      if (e && e.kind === 'stream' && e.partial) els.out.value = clean(e.partial);
      var m = friendlyError(e);
      if (m === null) setStatus('Conversão interrompida.');
      else setStatus(m, 'err');
      if (e && e.kind === 'http' && e.status === 401) toggleSettings(true);
    } finally {
      busy = false; ctl = null;
      els.out.readOnly = false;
      updateCount(); refresh();
    }
  }
  els.go.addEventListener('click', convert);
  els.stop.addEventListener('click', function () { if (ctl) ctl.abort(); });
  els.out.addEventListener('input', function () { els.badge.hidden = true; updateCount(); refresh(); });

  /* saída */
  els.copy.addEventListener('click', async function () {
    var text = els.out.value;
    if (!text) return;
    var done = false;
    try { await navigator.clipboard.writeText(text); done = true; } catch (e) {}
    if (!done) {
      els.out.focus(); els.out.select();
      try { done = document.execCommand('copy'); } catch (e) {}
    }
    setStatus(done ? 'Código copiado.' : 'Não foi possível copiar. Selecione o texto e copie manualmente.', done ? 'ok' : 'err');
  });
  els.overleaf.addEventListener('click', function () {
    if (!els.out.value) return;
    var f = document.createElement('form');
    f.method = 'POST'; f.action = 'https://www.overleaf.com/docs'; f.target = '_blank'; f.style.display = 'none';
    [['encoded_snip', encodeURIComponent(ensureDocument(els.out.value))], ['snip_name', 'fototex.tex'], ['engine', 'pdflatex']]
      .forEach(function (p) {
        var i = document.createElement('input');
        i.type = 'hidden'; i.name = p[0]; i.value = p[1];
        f.appendChild(i);
      });
    document.body.appendChild(f);
    f.submit();
    f.remove();
    setStatus('Enviado ao Overleaf em uma nova aba.', 'ok');
  });
  els.dl.addEventListener('click', function () {
    if (!els.out.value) return;
    var blob = new Blob([els.out.value], { type: 'application/x-tex' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = 'fototex.tex';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  });
  if (navigator.share) {
    els.share.hidden = false;
    els.share.addEventListener('click', function () {
      if (!els.out.value) return;
      navigator.share({ title: 'FotoTeX', text: els.out.value }).catch(function () {});
    });
  }

  /* instalação */
  var deferred = null;
  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault(); deferred = e; els.install.hidden = false;
  });
  window.addEventListener('appinstalled', function () { els.install.hidden = true; deferred = null; });
  els.install.addEventListener('click', async function () {
    if (!deferred) return;
    deferred.prompt();
    try { await deferred.userChoice; } catch (e) {}
    deferred = null; els.install.hidden = true;
  });
  var standalone = (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone;
  if (/iphone|ipad|ipod/i.test(navigator.userAgent) && !standalone) els.iosHint.hidden = false;
  if ('serviceWorker' in navigator && location.protocol.indexOf('http') === 0) {
    navigator.serviceWorker.register('sw.js').catch(function () {});
  }

  /* início */
  renderKeyInfo();
  updateCount();
  refresh();
  if (!getKey()) {
    showNotice('Para começar, cole sua chave da API em Configurar.');
  }
})(typeof window !== 'undefined' ? window : globalThis);
