'use strict';

// TUDOLIVROS — leitor de documentos, sem frameworks e sem CDNs.
// TXT/MD: texto puro. PDF: visualizador nativo do navegador.
// EPUB: ZIP lido no navegador (DecompressionStream deflate-raw) + OPF/spine.
// MOBI: cabecalho PDB + descompressao PalmDOC.
// Tudo sanitizado: nenhum script ou elemento ativo do documento entra na pagina.

(function () {
  const decoderUtf8 = new TextDecoder('utf-8');
  const PREFS_KEY = 'tudolivros_leitor';
  const urlsTemporarias = [];
  let pdfJsPromise = null;

  const PADRAO = { tema: 'normal', tamanho: 18, espaco: 1.6, largura: 720 };

  function lerPreferencias() {
    try {
      return Object.assign({}, PADRAO, JSON.parse(localStorage.getItem(PREFS_KEY) || '{}'));
    } catch (_) {
      return Object.assign({}, PADRAO);
    }
  }

  function salvarPreferencias(p) {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(p)); } catch (_) { /* sem storage */ }
  }

  function limparUrls() {
    while (urlsTemporarias.length) URL.revokeObjectURL(urlsTemporarias.pop());
  }

  // ---------- PDF.JS LOCAL (sem CDN) ----------
  function carregarScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = () => reject(new Error('FALHA AO CARREGAR pdf.js LOCAL.'));
      document.head.appendChild(s);
    });
  }

  async function garantirPdfJs() {
    const base = document.baseURI;
    if (!pdfJsPromise) {
      pdfJsPromise = (window.pdfjsLib ? Promise.resolve()
        : carregarScript(new URL('vendor/pdf/pdf.min.js', base).href))
        .then(() => {
          if (!window.pdfjsLib) throw new Error('pdf.js NÃO INICIALIZOU.');
          window.pdfjsLib.GlobalWorkerOptions.workerSrc =
            new URL('vendor/pdf/pdf.worker.min.js', base).href;
          return window.pdfjsLib;
        });
    }
    return pdfJsPromise;
  }

  async function renderizarPdfPagina(doc, numero, canvas, camadaTexto, escala) {
    const pagina = await doc.getPage(numero);
    const viewport = pagina.getViewport({ scale: escala || 1.25 });
    const densidade = Math.min(window.devicePixelRatio || 1, 1.5);
    canvas.width = Math.floor(viewport.width * densidade);
    canvas.height = Math.floor(viewport.height * densidade);
    canvas.style.width = Math.floor(viewport.width) + 'px';
    canvas.style.height = Math.floor(viewport.height) + 'px';
    const ctx = canvas.getContext('2d');
    // Fundo branco opaco garante inversao e filtro de cor forcados em PDFs transparentes.
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const transformacao = densidade === 1 ? undefined : [densidade, 0, 0, densidade, 0, 0];
    const renderizacao = pagina.render({ canvasContext: ctx, viewport, transform: transformacao }).promise;
    await Promise.race([
      renderizacao,
      new Promise((_, rejeitar) => setTimeout(() => rejeitar(new Error('RENDER_PDF_TIMEOUT')), 12000)),
    ]);

    if (camadaTexto) {
      camadaTexto.textContent = '';
      camadaTexto.style.width = Math.floor(viewport.width) + 'px';
      camadaTexto.style.height = Math.floor(viewport.height) + 'px';
      const conteudo = await pagina.getTextContent();
      const camada = window.pdfjsLib.renderTextLayer({
        textContentSource: conteudo,
        container: camadaTexto,
        viewport,
      });
      if (camada && typeof camada.render === 'function') {
        await Promise.race([
          camada.render(),
          new Promise((_, rejeitar) => setTimeout(() => rejeitar(new Error('CAMADA_TEXTO_TIMEOUT')), 5000)),
        ]);
      }
    }
    return { largura: viewport.width, altura: viewport.height };
  }

  function destacarTermo(container, termo) {
    container.querySelectorAll('mark[data-tl]').forEach((m) => {
      m.replaceWith(document.createTextNode(m.textContent));
    });
    container.normalize();
    const agulha = String(termo || '').trim().toLowerCase();
    if (!agulha) return 0;

    const caminhador = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, {
      acceptNode: (no) => (no.parentElement && !no.parentElement.closest('mark'))
        ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT,
    });
    const nos = [];
    while (caminhador.nextNode()) nos.push(caminhador.currentNode);

    let total = 0;
    for (const no of nos) {
      const texto = no.nodeValue;
      const minusculas = texto.toLowerCase();
      let posicao = minusculas.indexOf(agulha);
      if (posicao < 0) continue;
      const frag = document.createDocumentFragment();
      let inicio = 0;
      while (posicao >= 0) {
        frag.appendChild(document.createTextNode(texto.slice(inicio, posicao)));
        const marca = document.createElement('mark');
        marca.dataset.tl = '1';
        marca.textContent = texto.slice(posicao, posicao + agulha.length);
        frag.appendChild(marca);
        inicio = posicao + agulha.length;
        posicao = minusculas.indexOf(agulha, inicio);
        total++;
      }
      frag.appendChild(document.createTextNode(texto.slice(inicio)));
      no.replaceWith(frag);
    }
    return total;
  }

  function contarPalavrasHtml(html) {
    try {
      const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
      return (doc.body.textContent.match(/\S+/g) || []).length;
    } catch (_) {
      return 0;
    }
  }

  function escapeHtml(texto) {
    return String(texto)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function slug(texto) {
    return String(texto || '')
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  }

  // ---------- SANITIZAÇÃO ----------
  const PERMITIDAS = new Set([
    'P', 'DIV', 'SPAN', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BR', 'HR',
    'EM', 'STRONG', 'B', 'I', 'U', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'IMG',
    'TABLE', 'TR', 'TD', 'TH', 'TBODY', 'THEAD', 'PRE', 'CODE', 'A',
    'SUB', 'SUP', 'FIGURE', 'FIGCAPTION', 'SECTION', 'ARTICLE', 'DL', 'DT', 'DD',
  ]);
  const PROIBIDAS = new Set([
    'SCRIPT', 'STYLE', 'LINK', 'META', 'BASE', 'IFRAME', 'OBJECT', 'EMBED',
    'FORM', 'INPUT', 'BUTTON', 'SVG', 'AUDIO', 'VIDEO', 'NOSCRIPT', 'TEMPLATE',
  ]);

  function limparNo(no) {
    const filhos = Array.from(no.children || []);
    for (const filho of filhos) {
      if (!filho.parentNode) continue;
      if (PROIBIDAS.has(filho.tagName)) { filho.remove(); continue; }
      if (!PERMITIDAS.has(filho.tagName)) {
        const internos = Array.from(filho.childNodes);
        internos.forEach((n) => no.insertBefore(n, filho));
        filho.remove();
        internos.forEach((n) => { if (n.nodeType === 1) limparNo(n); });
        continue;
      }
      for (const attr of Array.from(filho.attributes)) {
        const nome = attr.name.toLowerCase();
        if (nome.startsWith('on') || nome === 'style' || nome === 'srcdoc' || nome === 'srcset') {
          filho.removeAttribute(attr.name);
        } else if (nome === 'href' && /^\s*javascript:/i.test(attr.value)) {
          filho.removeAttribute('href');
        }
      }
      limparNo(filho);
    }
  }

  function sanitizarHtml(html) {
    const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
    limparNo(doc.body);
    return doc.body.innerHTML;
  }

  function tituloDe(html, fallback) {
    try {
      const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
      const h = doc.querySelector('h1, h2, h3, title');
      if (h && h.textContent.trim()) return h.textContent.trim().slice(0, 120);
    } catch (_) { /* segue */ }
    return fallback;
  }

  // ---------- TEXTO PURO / MARKDOWN ----------
  function formatarTexto(texto, markdown) {
    const linhas = escapeHtml(texto).split(/\r?\n/);
    return linhas.map((linha) => {
      if (!markdown) return linha;
      if (/^###\s+/.test(linha)) return '<h4>' + linha.replace(/^###\s+/, '') + '</h4>';
      if (/^##\s+/.test(linha)) return '<h3>' + linha.replace(/^##\s+/, '') + '</h3>';
      if (/^#\s+/.test(linha)) return '<h2>' + linha.replace(/^#\s+/, '') + '</h2>';
      return linha
        .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
        .replace(/\*([^*]+)\*/g, '<em>$1</em>');
    }).join('<br>');
  }

  function capitulosDeTexto(texto, markdown) {
    let brutos = texto.split(/\f/).filter((p) => p.trim());
    if (brutos.length <= 1) {
      // Textos longos sao divididos em partes para nao travar o navegador.
      brutos = [];
      const tamanho = 14000;
      for (let i = 0; i < texto.length; i += tamanho) {
        let fim = Math.min(i + tamanho, texto.length);
        if (fim < texto.length) {
          const corte = texto.lastIndexOf('\n\n', fim);
          if (corte > i + tamanho / 2) fim = corte;
        }
        brutos.push(texto.slice(i, fim));
      }
    }
    return brutos.map((parte, i) => ({
      titulo: brutos.length === 1 ? (markdown ? 'Texto' : 'Texto integral')
        : 'Parte ' + (i + 1),
      html: '<p>' + formatarTexto(parte.trim(), markdown) + '</p>',
    }));
  }

  function decodificarTexto(bytes) {
    const amostra = bytes.subarray(0, 4);
    if (amostra[0] === 0xFF && amostra[1] === 0xFE) {
      return new TextDecoder('utf-16le').decode(bytes).replace(/^\uFEFF/, '');
    }
    return decoderUtf8.decode(bytes).replace(/^\uFEFF/, '');
  }

  // ---------- ZIP (EPUB) ----------
  function abrirZip(buf) {
    const dv = new DataView(buf);
    const u8 = new Uint8Array(buf);
    let eocd = -1;
    const inicio = Math.max(0, buf.byteLength - 66000);
    for (let i = buf.byteLength - 22; i >= inicio; i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('EPUB INVÁLIDO: FALTOU O DIRETÓRIO ZIP.');

    const total = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    const entradas = new Map();

    for (let n = 0; n < total; n++) {
      if (p + 46 > buf.byteLength || dv.getUint32(p, true) !== 0x02014b50) break;
      const metodo = dv.getUint16(p + 10, true);
      const tamanhoComprimido = dv.getUint32(p + 20, true);
      const nomeLen = dv.getUint16(p + 28, true);
      const extraLen = dv.getUint16(p + 30, true);
      const comentLen = dv.getUint16(p + 32, true);
      const offsetLocal = dv.getUint32(p + 42, true);
      const nome = decoderUtf8.decode(u8.subarray(p + 46, p + 46 + nomeLen));
      entradas.set(nome, { metodo, tamanhoComprimido, offsetLocal });
      p += 46 + nomeLen + extraLen + comentLen;
    }

    return {
      nomes: Array.from(entradas.keys()),
      async ler(nome) {
        const e = entradas.get(nome);
        if (!e) return null;
        const nl = dv.getUint16(e.offsetLocal + 26, true);
        const el = dv.getUint16(e.offsetLocal + 28, true);
        const inicioDados = e.offsetLocal + 30 + nl + el;
        const dados = u8.subarray(inicioDados, inicioDados + e.tamanhoComprimido);
        if (e.metodo === 0) return dados;
        if (e.metodo === 8) {
          if (typeof DecompressionStream === 'undefined') {
            throw new Error('ESTE NAVEGADOR NÃO DESCOMPRIME EPUB. ATUALIZE O CHROME/EDGE/FIREFOX.');
          }
          const fluxo = new Blob([dados]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
          return new Uint8Array(await new Response(fluxo).arrayBuffer());
        }
        throw new Error('COMPRESSÃO DE EPUB NÃO SUPORTADA (' + e.metodo + ').');
      },
    };
  }

  function seguroDecode(texto) {
    try { return decodeURIComponent(texto); } catch (_) { return texto; }
  }

  function caminhoRelativo(base, href) {
    const partes = String(base || '').split('/').filter(Boolean);
    partes.pop();
    for (const parte of String(href || '').split('/')) {
      if (!parte || parte === '.') continue;
      if (parte === '..') partes.pop();
      else partes.push(parte);
    }
    return partes.join('/');
  }

  function resolverZip(zip, nome) {
    if (zip.nomes.includes(nome)) return nome;
    const alvo = seguroDecode(nome);
    return zip.nomes.find((n) => seguroDecode(n) === alvo) || null;
  }

  function contentType(nome) {
    const ext = (nome.split('.').pop() || '').toLowerCase();
    if (ext === 'png') return 'image/png';
    if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
    if (ext === 'gif') return 'image/gif';
    if (ext === 'webp') return 'image/webp';
    if (ext === 'svg') return 'image/svg+xml';
    return 'application/octet-stream';
  }

  async function epubParaCapitulos(zip) {
    const bytesContainer = await zip.ler('META-INF/container.xml');
    if (!bytesContainer) throw new Error('EPUB SEM META-INF/CONTAINER.XML.');
    const xmlContainer = new DOMParser().parseFromString(decodificarTexto(bytesContainer), 'application/xml');
    const raiz = xmlContainer.querySelector('rootfile');
    const caminhoOpf = raiz && raiz.getAttribute('full-path');
    if (!caminhoOpf) throw new Error('EPUB SEM ARQUIVO OPF.');

    const bytesOpf = await zip.ler(caminhoOpf);
    if (!bytesOpf) throw new Error('ARQUIVO OPF NÃO ENCONTRADO NO EPUB.');
    const opf = new DOMParser().parseFromString(decodificarTexto(bytesOpf), 'application/xml');
    const manifest = new Map();
    opf.querySelectorAll('manifest item').forEach((item) => {
      manifest.set(item.getAttribute('id'), {
        href: seguroDecode(item.getAttribute('href') || ''),
        media: (item.getAttribute('media-type') || '').toLowerCase(),
      });
    });

    const capitulos = [];
    const sequencia = Array.from(opf.querySelectorAll('spine itemref'));

    for (let i = 0; i < sequencia.length; i++) {
      const item = manifest.get(sequencia[i].getAttribute('idref'));
      if (!item) continue;
      const ehHtml = /html|xhtml/.test(item.media) || /\.(x?html|htm)$/i.test(item.href);
      if (!ehHtml) continue;
      const caminho = resolverZip(zip, caminhoRelativo(caminhoOpf, item.href));
      if (!caminho) continue;
      const idx = capitulos.length + 1;
      const nomeBase = decodeURIComponent(item.href.split('/').pop() || '').replace(/\.[^.]+$/, '');
      const cap = {
        titulo: nomeBase || ('Capítulo ' + idx),
        html: '',
        loaded: false,
        async carregar() {
          if (cap.loaded) return cap;
          const bytes = await zip.ler(caminho);
          if (!bytes) { cap.loaded = true; return cap; }
          const doc = new DOMParser().parseFromString(decodificarTexto(bytes), 'text/html');
          for (const img of Array.from(doc.querySelectorAll('img[src]'))) {
            const src = seguroDecode(img.getAttribute('src'));
            if (/^(data:|https?:|blob:)/i.test(src)) continue;
            const nomeImg = resolverZip(zip, caminhoRelativo(caminho, src));
            if (!nomeImg) continue;
            const dadosImg = await zip.ler(nomeImg);
            if (!dadosImg) continue;
            const url = URL.createObjectURL(new Blob([dadosImg], { type: contentType(nomeImg) }));
            urlsTemporarias.push(url);
            img.setAttribute('src', url);
          }
          limparNo(doc.body);
          cap.html = doc.body.innerHTML;
          cap.titulo = tituloDe(cap.html, 'Capítulo ' + idx);
          cap.loaded = true;
          return cap;
        },
      };
      capitulos.push(cap);
    }

    if (!capitulos.length) throw new Error('NENHUM CAPÍTULO LEGÍVEL FOI ENCONTRADO NO EPUB.');
    await capitulos[0].carregar();
    return capitulos;
  }

  async function carregarCapitulo(cap) {
    if (!cap) return cap;
    if (typeof cap.carregar === 'function' && !cap.loaded) {
      await cap.carregar();
    }
    return cap;
  }

  // ---------- MOBI (PalmDOC) ----------
  function copiarDe(out, distancia, quantidade) {
    const inicio = out.length - distancia;
    if (inicio < 0) return;
    for (let k = 0; k < quantidade; k++) out.push(out[inicio + (k % distancia)]);
  }

  function descomprimirPalm(dados) {
    const out = [];
    let i = 0;
    let fim = dados.length;
    if (dados.length && (dados[0] & 0x80)) {
      const finais = dados[0] & 0x03;
      i = 1;
      fim = Math.max(1, dados.length - finais);
    }
    while (i < fim) {
      const c = dados[i++];
      if (c === 0) {
        out.push(0);
      } else if (c <= 8) {
        for (let k = 0; k < c && i < fim; k++) out.push(dados[i++]);
      } else if (c <= 0x0f) {
        if (i >= fim) break;
        const v = ((c & 0x0f) << 8) | dados[i++];
        copiarDe(out, (v >> 2) + 1, (v & 0x03) + 3);
      } else if (c <= 0x7f) {
        if (i >= fim) break;
        const v = ((c & 0x07) << 8) | dados[i++];
        copiarDe(out, v + 1, (c >> 3) + 4);
      } else {
        out.push(c ^ 0x80);
      }
    }
    return Uint8Array.from(out);
  }

  function mobiParaTexto(buf) {
    const dv = new DataView(buf);
    const u8 = new Uint8Array(buf);
    if (buf.byteLength < 78) throw new Error('MOBI INVÁLIDO OU MUITO CURTO.');
    const totalRegistros = dv.getUint16(76, false);
    const offsetRegistro = (i) => dv.getUint32(78 + i * 8, false);
    const primeiro = offsetRegistro(0);

    const compressao = dv.getUint16(primeiro, false);
    const quantidade = dv.getUint16(primeiro + 8, false);
    let encoding = 1252;
    if (primeiro + 20 <= buf.byteLength) {
      const ident = String.fromCharCode.apply(null, u8.subarray(primeiro + 16, primeiro + 20));
      if (ident === 'MOBI') encoding = dv.getUint32(primeiro + 28, false);
    }
    const dec = encoding === 65001 ? new TextDecoder('utf-8') : new TextDecoder('windows-1252');

    const pedacos = [];
    for (let i = 1; i <= quantidade && i < totalRegistros; i++) {
      const inicio = offsetRegistro(i);
      const fim = i + 1 < totalRegistros ? offsetRegistro(i + 1) : buf.byteLength;
      let bloco = u8.subarray(inicio, Math.min(fim, buf.byteLength));
      if (compressao === 1 || compressao === 2) bloco = descomprimirPalm(bloco);
      pedacos.push(dec.decode(bloco));
    }
    if (!pedacos.length) throw new Error('NENHUM TEXTO FOI ENCONTRADO NO MOBI.');
    return pedacos.join('');
  }

  function capitulosDeMobi(texto) {
    const comQuebras = texto.replace(/<mbp:pagebreak\s*\/?>/gi, '<hr>');
    let trechos = comQuebras.split(/(?=<h[12]\b)/i).filter((s) => s.trim());
    if (trechos.length <= 1) {
      const tamanho = 14000;
      trechos = [];
      for (let i = 0; i < comQuebras.length; i += tamanho) trechos.push(comQuebras.slice(i, i + tamanho));
    }
    return trechos.map((trecho, i) => ({
      titulo: tituloDe(trecho, 'Capítulo ' + (i + 1)),
      html: sanitizarHtml(trecho),
    }));
  }

  // ---------- API PÚBLICA ----------
  async function carregar(livro, base, token) {
    limparUrls();
    const sufixo = livro.isPublic ? '' : '?token=' + encodeURIComponent(token || '');
    const url = base + '/api/livros/' + encodeURIComponent(livro.id) + '/stream' + sufixo;
    const formato = livro.formato || (livro.originalName || '').split('.').pop().toLowerCase();

    if (formato === 'pdf') {
      // pdf.js local faz download por faixas (Range) sob demanda, sem baixar o PDF inteiro de fundo.
      await garantirPdfJs();
      const tarefa = window.pdfjsLib.getDocument({
        url,
        rangeChunkSize: 524288,
        disableAutoFetch: true,
        disableStream: true,
      });
      const doc = await tarefa.promise;
      return {
        tipo: 'pdfjs', formato, doc, pdfUrl: url,
        capitulos: [], total: doc.numPages, palavras: 0,
      };
    }

    const resposta = await fetch(url);
    if (!resposta.ok) throw new Error('FALHA AO ABRIR O ARQUIVO (' + resposta.status + ').');
    const buf = await resposta.arrayBuffer();
    if (formato === 'epub') {
      const capitulos = await epubParaCapitulos(abrirZip(buf));
      return { tipo: 'texto', formato, capitulos, total: capitulos.length, pdfUrl: null, palavras: 0 };
    }
    if (formato === 'mobi') {
      const capitulos = capitulosDeMobi(mobiParaTexto(buf));
      const palavras = capitulos.reduce((n, c) => n + contarPalavrasHtml(c.html), 0);
      return { tipo: 'texto', formato, capitulos, total: capitulos.length, pdfUrl: null, palavras };
    }
    const texto = decodificarTexto(new Uint8Array(buf));
    const capitulos = capitulosDeTexto(texto, formato === 'md');
    const palavras = (texto.match(/\S+/g) || []).length;
    return { tipo: 'texto', formato, capitulos, total: capitulos.length, pdfUrl: null, palavras };
  }

  function aplicarPreferencias(elemento, prefs) {
    if (!elemento) return;
    elemento.classList.toggle('leitor-conforto', prefs.tema === 'conforto');
    elemento.classList.toggle('leitor-invertido', prefs.tema === 'invertido');
    elemento.style.setProperty('--leitor-tamanho', prefs.tamanho + 'px');
    elemento.style.setProperty('--leitor-espaco', String(prefs.espaco));
    elemento.style.setProperty('--leitor-largura', prefs.largura + 'px');
  }

  function urlDownload(livro, base, token) {
    const sufixo = livro.isPublic ? '' : '?token=' + encodeURIComponent(token || '');
    return base + '/api/livros/' + encodeURIComponent(livro.id) + '/download' + sufixo;
  }

  window.TudolivrosReader = {
    carregar,
    carregarCapitulo,
    sanitizarHtml,
    lerPreferencias,
    salvarPreferencias,
    aplicarPreferencias,
    renderizarPdfPagina,
    destacarTermo,
    urlDownload,
    limparUrls,
    slug,
    PADRAO,
  };
})();
