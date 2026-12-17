'use strict';

const $ = (id) => document.getElementById(id);
const token = localStorage.getItem('tudolivros_token') || '';
const R = window.TudolivrosReader;

const NO_PAGES = location.hostname.toLowerCase() === 'gabrielrpoubel.github.io'
  || location.pathname.startsWith('/tudolivros-site');
let API_BASES = NO_PAGES ? ['http://localhost:3001', 'http://127.0.0.1:3001'] : [''];
let API_BASE = API_BASES[0];

async function buscarTunnelDados() {
  try {
    const resposta = await fetch(new URL('tunnel-url.json', document.baseURI).href, { cache: 'no-store' });
    if (resposta.ok) {
      const dados = await resposta.json();
      return {
        url: dados.url && /^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/i.test(dados.url) ? dados.url : '',
        proxy: dados.proxy && /^https:\/\/[a-z0-9.-]+\.workers\.dev$/i.test(dados.proxy) ? dados.proxy : '',
      };
    }
  } catch (_) { /* sem dados publicados */ }
  return { url: '', proxy: '' };
}

async function descobrirApi() {
  if (!NO_PAGES) return;
  const dados = await buscarTunnelDados();
  API_BASES = [];
  if (dados.proxy) API_BASES.push(dados.proxy);
  if (dados.url) API_BASES.push(dados.url);
  API_BASES.push('http://localhost:3001', 'http://127.0.0.1:3001');
  API_BASE = API_BASES[0];
}

const BASE_PATH = location.pathname.startsWith('/tudolivros-site') ? '/tudolivros-site' : '';

function statusEp(texto, erro) {
  const el = $('status-ep');
  el.textContent = erro ? t('INDISPONIVEL') : texto;
  el.style.color = erro ? '#fff' : '#b3b3b3';
}

async function api(caminho, opcoes = {}, revalidar = true) {
  const headers = Object.assign({}, opcoes.headers || {});
  if (token) headers.Authorization = 'Bearer ' + token;
  if (opcoes.body && !(opcoes.body instanceof FormData)) headers['Content-Type'] = 'application/json';

  let ultimoErro = null;
  for (const base of API_BASES) {
    try {
      const init = { ...opcoes, headers };
      if (NO_PAGES && /^http:\/\/(localhost|127\.0\.0\.1)(:|\/)/.test(base)) {
        init.targetAddressSpace = 'loopback';
      }
      const resposta = await fetch(base + caminho, init);
      API_BASE = base;
      let dados = {};
      try { dados = await resposta.json(); } catch (_) { /* resposta sem JSON */ }
      if (!resposta.ok) {
        const erro = new Error(dados.error || 'ERRO HTTP ' + resposta.status);
        erro.status = resposta.status;
        throw erro;
      }
      return dados;
    } catch (e) {
      if (e.status) throw e;
      ultimoErro = e;
    }
  }
  if (NO_PAGES && revalidar) {
    const anterior = API_BASES.join('|');
    await descobrirApi();
    if (API_BASES.join('|') !== anterior) return api(caminho, opcoes, false);
  }
  throw ultimoErro || new Error('FALHA DE REDE');
}

function no(tag, classe, texto) {
  const el = document.createElement(tag);
  if (classe) el.className = classe;
  if (texto !== undefined) el.textContent = texto;
  return el;
}

function link(texto, href) {
  const a = no('a', null, texto);
  a.href = href;
  return a;
}

function urlLivro(l) {
  return urlComIdioma(BASE_PATH + '/' + encodeURIComponent(R.slug(l.autor || 'desconhecido'))
    + '/' + encodeURIComponent(R.slug(l.title)));
}

function urlDoAutor(autor) {
  return urlComIdioma(BASE_PATH + '/?autor=' + encodeURIComponent(autor));
}

function aplicarTraducao() {
  document.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
  document.documentElement.lang = idiomaAtual;
  document.querySelectorAll('#menu-idioma button').forEach((b) => {
    b.classList.toggle('ativo', b.dataset.lang === idiomaAtual);
  });
  $('texto-comentario').placeholder = t('SEU_COMENTARIO');
  $('busca-livro').placeholder = t('BUSCAR_NO_LIVRO');
  $('btn-comentar').textContent = t('COMENTAR');
  $('comentarios-titulo').textContent = t('COMENTARIOS');
}

let livro = null;
let eu = null;
let prefs = R.lerPreferencias();
let conteudo = null;
let indiceCapitulo = 0;
let paginaPdf = 1;
let escalaPdf = 1.25;
let modoPdfNativo = false;
let termoBusca = '';
let totalOcorrencias = 0;
let timerProgresso = null;

function atualizarBotoesTema() {
  $('tema-normal').classList.toggle('selecionado', prefs.tema === 'normal');
  $('tema-conforto').classList.toggle('selecionado', prefs.tema === 'conforto');
  $('tema-inverso').classList.toggle('selecionado', prefs.tema === 'invertido');
  $('tema-normal').title = t('TEMA_NORMAL');
  $('tema-conforto').title = t('CONFORTO_DICA');
  $('tema-inverso').title = t('INVERSO_DICA');
  R.aplicarPreferencias($('leitor-area'), prefs);
  aplicarFiltroPdf();
}

function urlPdfTema() {
  let url = conteudo.pdfUrl.replace(/&?(inverter|conforto)=1/g, '');
  if (prefs.tema === 'invertido') url += (url.includes('?') ? '&' : '?') + 'inverter=1';
  else if (prefs.tema === 'conforto') url += (url.includes('?') ? '&' : '?') + 'conforto=1';
  return url;
}

function aplicarFiltroPdf() {
  if (modoPdfNativo && conteudo) {
    const iframe = $('leitor-iframe');
    const destino = urlPdfTema() + '#view=FitH&page=' + paginaPdf;
    if (iframe.src !== destino) iframe.src = destino;
  }
}

function salvarTema(tema) {
  prefs.tema = prefs.tema === tema ? 'normal' : tema;
  R.salvarPreferencias(prefs);
  atualizarBotoesTema();
}

let indiceRotulos = [];

function preencherIndice(rotulos, selecionado) {
  indiceRotulos = rotulos;
  const holder = $('sumario-lista');
  const filtro = $('busca-sumario').value.trim().toLowerCase();
  holder.textContent = '';
  rotulos.forEach((rotulo, i) => {
    if (filtro && !rotulo.toLowerCase().includes(filtro)) return;
    const b = no('button', i === selecionado ? 'ativo' : null, rotulo);
    b.type = 'button';
    b.addEventListener('click', () => {
      if (conteudo && conteudo.tipo === 'pdfjs') irParaPaginaPdf(i + 1);
      else mostrarCapitulo(i);
      $('sumario').hidden = true;
    });
    holder.appendChild(b);
  });
}

function atualizarRodape() {
  if (!conteudo) return;
  let texto = '';
  if (conteudo.tipo === 'pdfjs') {
    texto = t('PAGINA', paginaPdf, conteudo.total)
      + ' · ' + t('PROGRESSO', Math.round((paginaPdf / conteudo.total) * 100));
  } else {
    texto = t('PROGRESSO', Math.round(((indiceCapitulo + 1) / (conteudo.total || 1)) * 100));
  }
  if (termoBusca) texto += ' · ' + t('RESULTADOS_BUSCA', totalOcorrencias);
  $('leitor-rodape').textContent = texto;
}

async function mostrarCapitulo(i) {
  if (!conteudo || conteudo.tipo !== 'texto' || !conteudo.capitulos.length) return;
  indiceCapitulo = Math.max(0, Math.min(conteudo.capitulos.length - 1, i));
  const cap = conteudo.capitulos[indiceCapitulo];
  const corpo = $('leitor-corpo');
  corpo.classList.remove('modo-pdf');
  corpo.hidden = false;
  await R.carregarCapitulo(cap);
  corpo.textContent = '';

  const doc = new DOMParser().parseFromString(cap.html, 'text/html');
  Array.from(doc.body.childNodes).forEach((n) => corpo.appendChild(document.importNode(n, true)));
  totalOcorrencias = R.destacarTermo(corpo, termoBusca);

  $('leitor-capitulo').hidden = false;
  $('leitor-capitulo-titulo').textContent = t('CAPITULO', indiceCapitulo + 1, cap.titulo);
  preencherIndice(conteudo.capitulos.map((c, n) => t('CAPITULO', n + 1, c.titulo)), indiceCapitulo);
  $('cap-anterior').disabled = indiceCapitulo === 0;
  $('cap-proximo').disabled = indiceCapitulo === conteudo.capitulos.length - 1;
  corpo.scrollTop = 0;
  enviarProgresso((indiceCapitulo + 1) / conteudo.capitulos.length, 0);
  atualizarRodape();
  if (indiceCapitulo + 1 < conteudo.capitulos.length) {
    R.carregarCapitulo(conteudo.capitulos[indiceCapitulo + 1]).catch(() => {});
  }
}

async function mostrarPaginaPdf(n) {
  if (!conteudo || conteudo.tipo !== 'pdfjs') return;
  paginaPdf = Math.max(1, Math.min(conteudo.total, n));
  const corpo = $('leitor-corpo');
  corpo.classList.add('modo-pdf');
  corpo.hidden = false;
  corpo.textContent = '';

  const folha = no('div', 'pdf-pagina');
  const canvas = no('canvas', 'pdf-canvas');
  const camada = no('div', 'textLayer');
  folha.appendChild(canvas);
  folha.appendChild(camada);
  corpo.appendChild(folha);

  try {
    await R.renderizarPdfPagina(conteudo.doc, paginaPdf, canvas, camada, escalaPdf);
    totalOcorrencias = R.destacarTermo(camada, termoBusca);
    aplicarFiltroPdf();
  } catch (e) {
    try { await conteudo.doc.cleanup(); } catch (_) { /* já limpo */ }
    usarPdfNativo();
    return;
  }

  $('leitor-capitulo').hidden = false;
  $('leitor-capitulo-titulo').textContent = t('PAGINA', paginaPdf, conteudo.total);
  preencherIndice(
    Array.from({ length: conteudo.total }, (_, i) => t('PAGINA', i + 1, conteudo.total)),
    paginaPdf - 1
  );
  $('cap-anterior').disabled = paginaPdf === 1;
  $('cap-proximo').disabled = paginaPdf === conteudo.total;
  enviarProgresso(paginaPdf / conteudo.total, paginaPdf);
  atualizarRodape();
  corpo.scrollTop = 0;
}

function usarPdfNativo() {
  // Alguns navegadores não conseguem renderizar pdf.js. O visualizador nativo
  // continua funcionando e mantém a leitura disponível.
  modoPdfNativo = true;
  $('leitor-corpo').hidden = true;
  const iframe = $('leitor-iframe');
  iframe.hidden = false;
  iframe.src = urlPdfTema() + '#view=FitH&page=' + paginaPdf;
  $('leitor-pdf').hidden = false;
  const abrir = $('abrir-pdf');
  abrir.href = urlPdfTema() + '#page=' + paginaPdf;
  abrir.textContent = t('ABRIR_PDF');
  $('leitor-capitulo').hidden = false;
  $('leitor-capitulo-titulo').textContent = t('PAGINA', paginaPdf, conteudo.total);
  $('leitor-rodape').textContent = t('PAGINA', paginaPdf, conteudo.total)
    + ' · ' + t('PROGRESSO', Math.round((paginaPdf / conteudo.total) * 100));
  preencherIndice(
    Array.from({ length: conteudo.total }, (_, i) => t('PAGINA', i + 1, conteudo.total)),
    paginaPdf - 1
  );
  $('cap-anterior').disabled = paginaPdf === 1;
  $('cap-proximo').disabled = paginaPdf === conteudo.total;
  enviarProgresso(paginaPdf / conteudo.total, paginaPdf);
}

function enviarProgresso(valor, pagina) {
  if (!token || !livro) return;
  clearTimeout(timerProgresso);
  timerProgresso = setTimeout(async () => {
    try {
      await api('/api/livros/' + encodeURIComponent(livro.id) + '/progresso', {
        method: 'POST', body: JSON.stringify({ progresso: valor, pagina: pagina || 0 }),
      });
    } catch (_) { /* progresso é detalhe, não derruba a leitura */ }
  }, 900);
}

function configurarProgresso(inicial) {
  const corpo = $('leitor-corpo');
  const aoRolar = () => {
    if (!conteudo || conteudo.tipo !== 'texto') return;
    const maximo = corpo.scrollHeight - corpo.clientHeight;
    const fracao = maximo > 4 ? Math.min(1, corpo.scrollTop / maximo) : 1;
    enviarProgresso((indiceCapitulo + fracao) / conteudo.capitulos.length, 0);
  };
  corpo.addEventListener('scroll', aoRolar);
  if (inicial > 0) {
    requestAnimationFrame(() => {
      const maximo = corpo.scrollHeight - corpo.clientHeight;
      if (maximo > 4) corpo.scrollTop = maximo * Math.min(1, inicial);
    });
  }
}

async function buscarNoLivro() {
  if (!conteudo) return;
  if (!termoBusca) {
    totalOcorrencias = 0;
    if (conteudo.tipo === 'texto') mostrarCapitulo(indiceCapitulo);
    else await mostrarPaginaPdf(paginaPdf);
    return;
  }
  const agulha = termoBusca.toLowerCase();
  if (conteudo.tipo === 'texto') {
    for (let idx = 0; idx < conteudo.capitulos.length; idx++) {
      const c = conteudo.capitulos[idx];
      await R.carregarCapitulo(c);
      const d = new DOMParser().parseFromString(c.html, 'text/html');
      if (d.body.textContent.toLowerCase().includes(agulha)) {
        await mostrarCapitulo(idx);
        return;
      }
    }
    await mostrarCapitulo(indiceCapitulo);
  } else {
    for (let p = 1; p <= conteudo.total; p++) {
      try {
        const pagina = await conteudo.doc.getPage(p);
        const texto = (await pagina.getTextContent()).items.map((x) => x.str).join(' ');
        if (texto.toLowerCase().includes(agulha)) { await irParaPaginaPdf(p); return; }
      } catch (_) { /* segue */ }
    }
    statusEp(t('RESULTADOS_BUSCA', 0));
  }
}

async function configurarLeitor() {
  const area = $('leitor-area');
  area.hidden = false;
  $('leitor-formato').textContent = '[' + String(livro.formato || '').toUpperCase() + ']';
  atualizarBotoesTema();
  $('leitor-corpo').textContent = '';
  $('leitor-corpo').appendChild(no('div', 'leitor-mensagem', t('LIVRO_CARREGANDO')));

  const progressoReq = token
    ? api('/api/livros/' + encodeURIComponent(livro.id) + '/progresso').catch(() => ({ progresso: 0, pagina: 0 }))
    : Promise.resolve({ progresso: 0, pagina: 0 });

  try {
    const [carregado, inicial] = await Promise.all([
      R.carregar(livro, API_BASE, token),
      progressoReq,
    ]);
    conteudo = carregado;
    if (conteudo.palavras) {
      const el = $('tempo-leitura');
      if (el) el.textContent = ' · ' + t('MIN_LEITURA', Math.max(1, Math.round(conteudo.palavras / 200)));
    }
    if (conteudo.tipo === 'pdfjs') {
      $('leitor-pdf').hidden = false;
      const abrir = $('abrir-pdf');
      abrir.href = urlPdfTema();
      abrir.textContent = t('ABRIR_PDF');
      await mostrarPaginaPdf(Math.max(1, inicial.pagina || 1));
    } else {
      const cap = inicial.progresso > 0
        ? Math.min(conteudo.total - 1, Math.floor(inicial.progresso * conteudo.total)) : 0;
      await mostrarCapitulo(cap);
      configurarProgresso(inicial.progresso);
    }
  } catch (e) {
    statusEp(t('ERRO_LEITURA', e.message), true);
  }
}

async function carregarTrechos() {
  if (!token || !livro) return;
  try {
    renderTrechos(await api('/api/livros/' + encodeURIComponent(livro.id) + '/trechos'));
  } catch (_) { /* trechos são detalhe */ }
}

function renderTrechos(lista) {
  const box = $('trechos-box');
  const holder = $('trechos-lista');
  box.hidden = !lista.length || !token;
  holder.textContent = '';
  for (const trecho of lista) {
    const div = no('div', 'trecho');
    div.appendChild(no('div', null, '“' + trecho.texto + '”'));
    const meta = no('div', 'trecho-meta');
    meta.appendChild(document.createTextNode(
      (trecho.pagina ? t('PAGINA', trecho.pagina, conteudo?.total || trecho.pagina) : t('CAPITULO', trecho.capitulo + 1, ''))
      + ' · '
    ));
    const apagar = link(t('REMOVER'), '#');
    apagar.addEventListener('click', async (e) => {
      e.preventDefault();
      try {
        await api('/api/trechos/' + encodeURIComponent(trecho.id), { method: 'DELETE' });
        statusEp(t('TRECHO_APAGADO'));
        carregarTrechos();
      } catch (err) { statusEp('', !err.status); }
    });
    meta.appendChild(apagar);
    div.appendChild(meta);
    holder.appendChild(div);
  }
}

async function salvarTrecho() {
  const texto = (window.getSelection() || '').toString().trim();
  if (!texto) return statusEp('SELECIONE UM TRECHO.');
  try {
    await api('/api/livros/' + encodeURIComponent(livro.id) + '/trechos', {
      method: 'POST',
      body: JSON.stringify({
        texto,
        capitulo: indiceCapitulo,
        pagina: conteudo?.tipo === 'pdfjs' ? paginaPdf : 0,
        progresso: conteudo?.tipo === 'pdfjs' ? paginaPdf / conteudo.total
          : (indiceCapitulo + 1) / conteudo.total,
      }),
    });
    statusEp(t('TRECHO_SALVO'));
    window.getSelection().removeAllRanges();
    carregarTrechos();
  } catch (e) {
    statusEp(e.status >= 400 && e.status < 500 ? tErro(e.message) : '', !e.status);
  }
}

function renderComentarios(lista) {
  const meus = lista.filter((c) => eu && c.userLogin === eu.login).length;
  $('comentarios-contador').textContent = t('COMENTARIO_LIMITE', meus);
  const campo = $('texto-comentario');
  const botao = $('btn-comentar');
  if (campo) campo.disabled = meus >= 2;
  if (botao) botao.disabled = meus >= 2;

  const box = $('comentarios');
  box.textContent = '';
  if (lista.length === 0) {
    box.appendChild(no('div', 'vazio', t('SEM_COMENTARIOS')));
    return;
  }
  const locale = idiomaAtual === 'en' ? 'en-US' : idiomaAtual === 'es' ? 'es-ES' : 'pt-BR';
  for (const c of lista) {
    const div = no('div', 'comentario');
    const cab = no('div');
    const autorComentario = link('@' + c.userLogin, urlDoAutor(c.userLogin));
    autorComentario.className = 'quem';
    cab.appendChild(autorComentario);
    cab.appendChild(no('span', 'data', new Date(c.createdAt).toLocaleString(locale)));
    if (c.removivel) {
      const apagar = link(' ' + t('REMOVER'), '#');
      apagar.addEventListener('click', async (e) => {
        e.preventDefault();
        try {
          await api('/api/comments/' + encodeURIComponent(c.id), { method: 'DELETE' });
          await carregarComentarios();
        } catch (err) { statusEp('', !err.status); }
      });
      cab.appendChild(apagar);
    }
    div.appendChild(cab);
    div.appendChild(no('div', 'texto', c.texto));
    box.appendChild(div);
  }
}

async function carregarComentarios() {
  try {
    renderComentarios(await api('/api/livros/' + encodeURIComponent(livro.id) + '/comments'));
  } catch (e) { statusEp('', !e.status); }
}

async function comentar() {
  const texto = $('texto-comentario').value.trim();
  if (!texto) return statusEp(t('ESCREVA'));
  try {
    await api('/api/livros/' + encodeURIComponent(livro.id) + '/comments', {
      method: 'POST', body: JSON.stringify({ texto }),
    });
    $('texto-comentario').value = '';
    await carregarComentarios();
    statusEp(t('COMENTARIO_OK'));
  } catch (e) {
    statusEp(e.status >= 400 && e.status < 500 ? tErro(e.message) : '', !e.status);
  }
}

function medida(l) {
  if (l.paginas) return t('PAGINAS', l.paginas);
  if (l.palavras > 0) return t('PAGINAS', Math.max(1, Math.round(l.palavras / 250)));
  return t('SEM_PAGINAS');
}

function mostrarErroEp() {
  const box = $('aviso-ep');
  if (!box) return;
  box.hidden = false;
  box.textContent = '';
  const aviso = no('div', 'aviso-servidor');
  aviso.appendChild(no('h3', null, t('SERVIDOR_OFF_TITULO')));
  aviso.appendChild(no('p', null, t('SERVIDOR_OFF_DICA')));
  const tentar = no('button', null, t('TENTAR'));
  tentar.type = 'button';
  tentar.addEventListener('click', () => { box.hidden = true; main(); });
  aviso.appendChild(tentar);
  box.appendChild(aviso);
}

async function main() {
  $('voltar').href = urlComIdioma(BASE_PATH + '/');
  if ($('logo-inicio')) $('logo-inicio').href = urlComIdioma(BASE_PATH + '/');
  $('aviso-ep').hidden = true;
  $('status-ep').hidden = false;
  statusEp(t('CARREGANDO'));

  const partes = location.pathname.split('/').filter(Boolean);
  if (partes[0] === 'tudolivros-site') partes.shift();
  if (partes.length < 2) {
    statusEp(t('SEM_LIVRO'));
    return;
  }
  const autorSlug = decodeURIComponent(partes[0]);
  const tituloSlug = decodeURIComponent(partes.slice(1).join('/'));

  try {
    const [resultado, info] = await Promise.all([api('/api/livros?lang=all'), api('/api/me')]);
    eu = info.user;
    livro = resultado.find((l) => R.slug(l.autor) === autorSlug && R.slug(l.title) === tituloSlug);
    if (!livro) {
      statusEp(t('SEM_LIVRO'));
      return;
    }

    $('pagina').hidden = false;
    $('status-ep').hidden = true;
    $('titulo').textContent = livro.title;
    $('autor').textContent = '';
    $('autor').appendChild(link(t('TEXTO_DE', livro.autor), urlDoAutor(livro.autor)));
    $('autor').appendChild(document.createTextNode(' · ' + medida(livro)));
    if (livro.tempoLeitura) {
      const tempo = no('span', null, ' · ' + t('MIN_LEITURA', livro.tempoLeitura));
      tempo.id = 'tempo-leitura';
      $('autor').appendChild(tempo);
    }
    $('descricao').textContent = livro.description || t('SEM_DESCRICAO');
    $('sem-capa').textContent = t('SEM_IMAGEM');

    if (livro.image) {
      $('capa').src = API_BASE + '/api/imagem/' + encodeURIComponent(livro.image);
      $('capa').hidden = false;
    } else {
      $('sem-capa').hidden = false;
    }

    const daSequencia = resultado
      .filter((l) => R.slug(l.autor) === autorSlug)
      .sort((a, b) => b.createdAt - a.createdAt);
    const i = daSequencia.findIndex((l) => l.id === livro.id);
    if (i > 0) $('anterior').appendChild(link(t('ULTIMO'), urlLivro(daSequencia[i - 1])));
    if (i >= 0 && i < daSequencia.length - 1) {
      $('proximo').appendChild(link(t('PROXIMO'), urlLivro(daSequencia[i + 1])));
    }

    if (eu) $('form-comentario').hidden = false;

    if (eu && (livro.mine || eu.mod)) {
      const acoes = $('acoes');
      if (livro.image) {
        const removerImagem = link(t('REMOVER_IMG'), '#');
        removerImagem.addEventListener('click', async (e) => {
          e.preventDefault();
          try {
            await api('/api/livros/' + encodeURIComponent(livro.id) + '/image', { method: 'DELETE' });
            $('capa').hidden = true;
            $('sem-capa').hidden = false;
            statusEp(t('IMG_REMOVIDA'));
          } catch (err) { statusEp(err.status >= 400 && err.status < 500 ? tErro(err.message) : '', !err.status); }
        });
        acoes.appendChild(removerImagem);
        acoes.appendChild(document.createTextNode(' '));
      }
      const trocarImagem = link(t('TROCAR_IMG'), '#');
      trocarImagem.addEventListener('click', (e) => {
        e.preventDefault();
        $('troca-imagem-ep').value = '';
        $('troca-imagem-ep').click();
      });
      acoes.appendChild(trocarImagem);
      acoes.appendChild(document.createTextNode(' '));
      const trocarAutor = link(t('AUTOR_EDITAR'), '#');
      trocarAutor.addEventListener('click', async (e) => {
        e.preventDefault();
        const novo = prompt(t('NOVO_AUTOR'), livro.autor);
        if (!novo || !novo.trim()) return;
        try {
          await api('/api/livros/' + encodeURIComponent(livro.id), { method: 'PATCH', body: JSON.stringify({ autor: novo.trim() }) });
          location.href = urlLivro({ ...livro, autor: novo.trim() });
        } catch (err) { statusEp('', !err.status); }
      });
      acoes.appendChild(trocarAutor);
      if (eu.mod) {
        acoes.appendChild(document.createTextNode(' '));
        const apagarLivro = link(t('APAGAR_LIVRO'), '#');
        apagarLivro.addEventListener('click', async (e) => {
          e.preventDefault();
          if (!confirm(t('APAGAR_LIVRO_CONFIRMA'))) return;
          try {
            await api('/api/livros/' + encodeURIComponent(livro.id), { method: 'DELETE' });
            location.href = urlComIdioma(BASE_PATH + '/');
          } catch (err) { statusEp('', !err.status); }
        });
        acoes.appendChild(apagarLivro);
      }
    }

    await Promise.all([configurarLeitor(), carregarTrechos(), carregarComentarios()]);
  } catch (e) {
    statusEp('', !e.status);
    if (!e.status) mostrarErroEp();
  }
}

$('troca-imagem-ep').addEventListener('change', async () => {
  const arquivo = $('troca-imagem-ep').files[0];
  if (!arquivo || !livro) return;
  if (arquivo.size > 1024 * 1024) return statusEp(t('IMG_GRANDE'));
  const dados = new FormData();
  dados.append('imagem', arquivo);
  try {
    await api('/api/livros/' + encodeURIComponent(livro.id) + '/image', { method: 'POST', body: dados });
    location.reload();
  } catch (e) { statusEp(e.status >= 400 && e.status < 500 ? tErro(e.message) : '', !e.status); }
});

$('tema-normal').addEventListener('click', () => salvarTema('normal'));
$('tema-conforto').addEventListener('click', () => salvarTema('conforto'));
$('tema-inverso').addEventListener('click', () => salvarTema('invertido'));
function irParaPaginaPdf(n) {
  if (modoPdfNativo) {
    paginaPdf = Math.max(1, Math.min(conteudo.total, n));
    $('leitor-iframe').src = urlPdfTema() + '#view=FitH&page=' + paginaPdf;
    $('leitor-capitulo-titulo').textContent = t('PAGINA', paginaPdf, conteudo.total);
    $('leitor-rodape').textContent = t('PAGINA', paginaPdf, conteudo.total)
      + ' · ' + t('PROGRESSO', Math.round((paginaPdf / conteudo.total) * 100));
    $('cap-anterior').disabled = paginaPdf === 1;
    $('cap-proximo').disabled = paginaPdf === conteudo.total;
    aplicarFiltroPdf();
    enviarProgresso(paginaPdf / conteudo.total, paginaPdf);
    return;
  }
  mostrarPaginaPdf(n);
}

function ajustarFonte(delta) {
  if (conteudo && conteudo.tipo === 'pdfjs' && !modoPdfNativo) {
    const passo = delta > 0 ? 0.15 : -0.15;
    escalaPdf = Math.max(0.7, Math.min(2.5, Math.round((escalaPdf + passo) * 100) / 100));
    mostrarPaginaPdf(paginaPdf);
    return;
  }
  prefs.tamanho = Math.max(13, Math.min(30, prefs.tamanho + delta));
  R.salvarPreferencias(prefs);
  R.aplicarPreferencias($('leitor-area'), prefs);
}
$('fonte-menor').addEventListener('click', () => ajustarFonte(-2));
$('fonte-maior').addEventListener('click', () => ajustarFonte(2));

function navegar(delta) {
  if (conteudo && conteudo.tipo === 'pdfjs') irParaPaginaPdf(paginaPdf + delta);
  else mostrarCapitulo(indiceCapitulo + delta);
}
$('cap-anterior').addEventListener('click', () => navegar(-1));
$('cap-proximo').addEventListener('click', () => navegar(1));
function alternarSumario(abrir) {
  const painel = $('sumario');
  painel.hidden = abrir === undefined ? !painel.hidden : !abrir;
  if (!painel.hidden) {
    $('busca-sumario').value = '';
    preencherIndice(indiceRotulos, conteudo?.tipo === 'pdfjs' ? paginaPdf - 1 : indiceCapitulo);
    $('busca-sumario').focus();
  }
}
$('btn-sumario').addEventListener('click', () => alternarSumario());
$('fechar-sumario').addEventListener('click', () => alternarSumario(false));
$('busca-sumario').addEventListener('input', () => {
  preencherIndice(indiceRotulos, conteudo?.tipo === 'pdfjs' ? paginaPdf - 1 : indiceCapitulo);
});
$('marcar-trecho').addEventListener('click', salvarTrecho);
let timerBusca = null;
$('busca-livro').addEventListener('input', (e) => {
  termoBusca = e.target.value.trim();
  clearTimeout(timerBusca);
  timerBusca = setTimeout(buscarNoLivro, 350);
});

$('btn-idioma').addEventListener('click', () => { $('menu-idioma').hidden = !$('menu-idioma').hidden; });
document.querySelectorAll('#menu-idioma button').forEach((b) => {
  b.addEventListener('click', () => {
    const destino = new URL(location.href);
    destino.searchParams.set('lang', b.dataset.lang);
    location.href = destino.toString();
  });
});

$('btn-comentar').addEventListener('click', comentar);
$('texto-comentario').addEventListener('keydown', (e) => { if (e.key === 'Enter') comentar(); });

(async function iniciar() {
  aplicarTraducao();
  await descobrirApi();
  await main();
})();
