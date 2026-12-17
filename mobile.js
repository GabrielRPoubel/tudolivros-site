'use strict';

const $ = (id) => document.getElementById(id);
const R = window.TudolivrosReader;

const SITE_DOMAINS = ['gabrielrpoubel.github.io'];
const BASE_PATH = location.pathname.startsWith('/tudolivros-site') ? '/tudolivros-site' : '';
let API_BASES = (SITE_DOMAINS.includes(location.hostname.toLowerCase()) || !!BASE_PATH)
  ? ['http://localhost:3001', 'http://127.0.0.1:3001'] : [''];
let API_BASE = API_BASES[0];
let TUNNEL_URL = '';
let TUNNEL_PROXY = '';

async function descobrirApi() {
  if (!noSite()) return;
  try {
    const resposta = await fetch(new URL('tunnel-url.json', document.baseURI).href, { cache: 'no-store' });
    if (resposta.ok) {
      const dados = await resposta.json();
      TUNNEL_URL = dados.url && /^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/i.test(dados.url) ? dados.url : '';
      TUNNEL_PROXY = dados.proxy && /^https:\/\/[a-z0-9.-]+\.workers\.dev$/i.test(dados.proxy) ? dados.proxy : '';
    }
  } catch (_) { /* sem URL publicada */ }
  API_BASES = [];
  if (TUNNEL_PROXY) API_BASES.push(TUNNEL_PROXY);
  if (TUNNEL_URL) API_BASES.push(TUNNEL_URL);
  API_BASES.push('http://localhost:3001', 'http://127.0.0.1:3001');
  API_BASE = API_BASES[0];
}

const state = {
  token: localStorage.getItem('tudolivros_token') || '',
  me: null,
  livros: [],
  favoritos: [],
  depois: [],
  view: 'feed',
  filtroAutor: new URLSearchParams(location.search).get('autor') || null,
  busca: '',
  imagemPara: null,
  livro: null,
  querUpload: false,
  prefs: R.lerPreferencias(),
  conteudo: null,
  indiceCapitulo: 0,
  paginaPdf: 1,
  escalaPdf: 1.25,
  modoPdfNativo: false,
  termoBusca: '',
  totalOcorrencias: 0,
  paginaFeed: 0,
  totalPaginas: 0,
  continuar: [],
  timerProgresso: null,
  autorSlug: '',
  uploadModo: null,
  batchItens: [],
};

function msg(texto, erro) {
  const el = $('status');
  el.textContent = erro ? t('INDISPONIVEL') : texto;
  el.style.color = erro ? '#fff' : '#b3b3b3';
}

async function api(caminho, opcoes = {}, revalidar = true) {
  const headers = Object.assign({}, opcoes.headers || {});
  if (state.token) headers.Authorization = 'Bearer ' + state.token;
  if (opcoes.body && !(opcoes.body instanceof FormData)) headers['Content-Type'] = 'application/json';

  let ultimoErro = null;
  for (const base of API_BASES) {
    try {
      const init = { ...opcoes, headers };
      if (noSite() && /^http:\/\/(localhost|127\.0\.0\.1)(:|\/)/.test(base)) {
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
  if (noSite() && revalidar) {
    const anterior = API_BASES.join('|');
    await descobrirApi();
    if (API_BASES.join('|') !== anterior) return api(caminho, opcoes, false);
  }
  throw ultimoErro || new Error('FALHA DE REDE');
}

function el(tag, classe, texto) {
  const e = document.createElement(tag);
  if (classe) e.className = classe;
  if (texto !== undefined) e.textContent = texto;
  return e;
}

function botao(texto, acao, classe) {
  const b = el('button', 'btn' + (classe ? ' ' + classe : ''), texto);
  b.type = 'button';
  b.addEventListener('click', acao);
  return b;
}

function icone(tipo, preenchido) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '20');
  svg.setAttribute('height', '20');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('fill', preenchido ? 'currentColor' : 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');

  if (tipo === 'star') {
    const forma = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
    forma.setAttribute('points', '12,2 15,9 22,9.5 17,14 18.5,21 12,17 5.5,21 7,14 2,9.5 9,9');
    svg.appendChild(forma);
  } else {
    const circulo = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    circulo.setAttribute('cx', '12'); circulo.setAttribute('cy', '12'); circulo.setAttribute('r', '9');
    const ponteiros = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    ponteiros.setAttribute('d', 'M12 7v5l3 2');
    svg.appendChild(circulo);
    svg.appendChild(ponteiros);
  }
  return svg;
}

function linkTexto(texto, href, classe) {
  const a = el('a', classe || null, texto);
  a.href = href;
  return a;
}

function campo(rotulo, controle, dicaTexto) {
  const label = el('label', 'campo');
  label.appendChild(el('span', null, rotulo));
  label.appendChild(controle);
  if (dicaTexto) label.appendChild(el('small', 'contador', dicaTexto));
  label.htmlFor = controle.id;
  return label;
}

function medida(l) {
  if (l.paginas) return t('PAGINAS', l.paginas);
  if (l.palavras > 0) return t('PAGINAS', Math.max(1, Math.round(l.palavras / 250)));
  return t('SEM_PAGINAS');
}

function noSite() {
  return SITE_DOMAINS.includes(location.hostname.toLowerCase()) || !!BASE_PATH;
}

function urlLivro(l) {
  const p = new URLSearchParams();
  p.set('lang', idiomaAtual);
  const slugCaminho = encodeURIComponent(R.slug(l.autor || 'desconhecido'))
    + '/' + encodeURIComponent(R.slug(l.title));
  if (noSite()) {
    p.set('mobile', '1');
    return BASE_PATH + '/mobile.html?ep=' + encodeURIComponent(slugCaminho) + '&' + p.toString();
  }
  return '/mobile/' + slugCaminho + '?' + p.toString();
}

function urlInicio() {
  const p = new URLSearchParams();
  p.set('lang', idiomaAtual);
  if (noSite()) p.set('mobile', '1');
  return BASE_PATH + '/mobile.html?' + p.toString();
}

function urlAutor(autor) {
  const p = new URLSearchParams();
  p.set('lang', idiomaAtual);
  p.set('autor', autor);
  if (noSite()) p.set('mobile', '1');
  return BASE_PATH + '/mobile.html?' + p.toString();
}

function caminhos() {
  const ep = new URLSearchParams(location.search).get('ep');
  if (ep) return ep.split('/').filter(Boolean).map((s) => decodeURIComponent(s));
  const partes = location.pathname.split('/').filter(Boolean);
  if (partes[0] === 'tudolivros-site') partes.shift();
  if (partes[0] === 'mobile') partes.shift();
  return partes;
}

function aplicarTraducao() {
  document.querySelectorAll('[data-i18n]').forEach((e) => { e.textContent = t(e.dataset.i18n); });
  $('busca').placeholder = t('BUSCA');
  document.documentElement.lang = idiomaAtual;
  document.querySelectorAll('.menu-idioma button').forEach((b) => {
    b.classList.toggle('ativo', b.dataset.lang === idiomaAtual);
  });
  $('btn-idioma').setAttribute('aria-expanded', String(!$('menu-idioma').hidden));
  document.documentElement.classList.remove('aguardando-idioma');
}

function atualizarCabecalho() {
  const ep = state.view === 'livro';
  const formulario = state.view === 'upload' || state.view === 'conta';
  $('btn-voltar').hidden = !(ep || formulario);
  $('busca-box').hidden = ep || formulario;
  $('nav-inferior').hidden = ep;
  document.body.classList.toggle('com-nav', !ep);

  const titulos = {
    feed: 'TUDOLIVROS', favoritos: t('FAVORITOS'), depois: t('VER_DEPOIS'),
    upload: t('UPLOAD'), conta: state.me ? t('CONTA') : t('ENTRAR'), livro: 'TUDOLIVROS',
  };
  $('titulo-app').textContent = titulos[state.view] || 'TUDOLIVROS';

  document.querySelectorAll('#nav-inferior button').forEach((b) => {
    b.hidden = b.dataset.aba === 'upload' && !state.me;
    b.classList.toggle('ativo', b.dataset.aba === state.view);
  });
}

function irPara(view) {
  if (view === 'upload' && !state.me) view = 'conta';
  if (view === 'upload') {
    state.uploadModo = null;
    state.batchItens = [];
  }
  if (view === 'conta' || view === 'upload') msg('');
  state.livro = null;
  state.conteudo = null;
  state.paginaFeed = 0;
  state.view = view;
  if (view !== 'livro') state.livro = null;
  $('menu-idioma').hidden = true;
  $('btn-idioma').setAttribute('aria-expanded', 'false');
  window.scrollTo(0, 0);
  render();
}

function render() {
  atualizarCabecalho();
  const app = $('app');
  app.textContent = '';
  if (state.view === 'upload') return renderUpload(app);
  if (state.view === 'conta') return renderConta(app);
  if (state.view === 'livro') return renderLivro(app);
  return renderFeed(app);
}

async function carregar(inicial) {
  try {
    const modoLista = state.view === 'favoritos' || state.view === 'depois';
    const lang = modoLista ? 'all' : idiomaAtual;
    const filtro = state.filtroAutor ? '&autor=' + encodeURIComponent(state.filtroAutor) : '';
    const busca = state.busca ? '&q=' + encodeURIComponent(state.busca) : '';
    const paginacao = modoLista ? '' : ('&page=' + state.paginaFeed + '&limit=20');
    const consulta = '?lang=' + lang + filtro + busca + paginacao;
    const [eu, resultado, progressos] = await Promise.all([
      api('/api/me'),
      api('/api/livros' + consulta),
      state.token ? api('/api/progressos').catch(() => {
        state.token = ''; localStorage.removeItem('tudolivros_token'); return [];
      }) : Promise.resolve([]),
    ]);
    state.me = eu.user;
    state.favoritos = eu.favoritos || [];
    state.depois = eu.depois || [];
    const itens = Array.isArray(resultado) ? resultado : (resultado.itens || []);
    state.totalPaginas = Array.isArray(resultado) ? 1 : (resultado.paginas || 0);
    state.continuar = progressos.filter((p) => p.progresso > 0 && p.progresso < 1).slice(0, 1);
    state.livros = (modoLista || state.paginaFeed === 0) ? itens : state.livros.concat(itens);
    if (caminhos().length >= 2) {
      state.view = 'livro';
      $('app').textContent = '';
      atualizarCabecalho();
      await renderLivro($('app'));
    } else {
      render();
    }
    if (inicial) msg(state.me ? t('TERCEIROS') : t('CRIAR_CONTA_DICA'));
  } catch (e) {
    msg(t('FALHA_CARREGAR', e.message), true);
    const app = $('app');
    if (app && state.view !== 'livro') {
      app.textContent = '';
      const box = el('div', 'card');
      box.appendChild(el('p', 'secao-titulo', t('SERVIDOR_OFF_TITULO')));
      box.appendChild(el('p', 'dica', t('SERVIDOR_OFF_DICA')));
      box.appendChild(botao(t('TENTAR'), () => carregar(), 'primario largo'));
      app.appendChild(box);
    }
  }
}

function listaVisivel() {
  let lista = state.livros.slice();
  if (state.view === 'favoritos') lista = lista.filter((l) => state.favoritos.includes(l.id));
  if (state.view === 'depois') lista = lista.filter((l) => state.depois.includes(l.id));
  return lista.sort((a, b) => b.createdAt - a.createdAt);
}

function renderContinuarMobile(app) {
  if (!state.continuar.length || state.view !== 'feed') return;
  app.appendChild(el('p', 'secao-titulo', t('CONTINUAR_LENDO')));
  for (const item of state.continuar) {
    const linha = el('div', 'card');
    linha.appendChild(linkTexto(item.livro.title, urlLivro(item.livro), 'card-titulo'));
    const barra = el('div', 'continuar-barra');
    const preenchido = el('div', 'continuar-preenchido');
    preenchido.style.width = Math.round((item.progresso || 0) * 100) + '%';
    barra.appendChild(preenchido);
    linha.appendChild(barra);
    linha.appendChild(el('span', 'contador', ' ' + Math.round((item.progresso || 0) * 100) + '%'));
    app.appendChild(linha);
  }
}

function renderGaleriaMobile(app, lista) {
  const galeria = el('div', 'galeria');
  for (const l of lista) {
    const card = el('div', 'galeria-item');
    const capaLink = linkTexto('', urlLivro(l));
    if (l.image) {
      const img = el('img', 'galeria-capa');
      img.src = API_BASE + '/api/imagem/' + encodeURIComponent(l.image);
      img.alt = l.title;
      capaLink.appendChild(img);
    } else {
      capaLink.appendChild(el('div', 'galeria-capa galeria-sem-capa', t('SEM_IMAGEM')));
    }
    card.appendChild(capaLink);
    card.appendChild(linkTexto(l.title, urlLivro(l), 'galeria-titulo'));
    card.appendChild(el('div', 'galeria-autor', '- ' + l.autor));
    galeria.appendChild(card);
  }
  app.appendChild(galeria);
}

function renderFeed(app) {
  renderContinuarMobile(app);
  const titulo = state.view === 'favoritos' ? t('FAVORITOS_TITULO')
    : state.view === 'depois' ? t('VER_DEPOIS_TITULO')
      : state.filtroAutor ? t('FEED_DE', state.filtroAutor) : t('FEED_GERAL');

  const linha = el('div', 'secao-linha');
  linha.appendChild(el('p', 'secao-titulo', titulo));
  if (state.filtroAutor || state.view !== 'feed') {
    linha.appendChild(botao(t('VOLTAR_GERAL'), () => {
      state.filtroAutor = null; state.view = 'feed'; carregar();
    }));
  }
  app.appendChild(linha);

  const lista = listaVisivel();
  if (lista.length === 0) {
    app.appendChild(el('div', 'vazio', t('VAZIO')));
    return;
  }

  if (state.view === 'favoritos') {
    renderGaleriaMobile(app, lista);
    return;
  }

  for (const l of lista) {
    const card = el('div', 'card');
    card.appendChild(linkTexto(l.title, urlLivro(l), 'card-titulo'));

    const meta = el('div', 'card-meta');
    meta.appendChild(linkTexto('- ' + l.autor, urlAutor(l.autor)));
    meta.appendChild(document.createTextNode(' · ' + medida(l)));
    meta.appendChild(document.createTextNode(' · [' + String(l.formato || '').toUpperCase() + ']'));
    if (!l.isPublic) meta.appendChild(document.createTextNode(' · ' + t('PRIVADO')));
    card.appendChild(meta);

    const acoes = el('div', 'acoes');
    acoes.appendChild(linkTexto(t('LER'), urlLivro(l), 'btn'));
    acoes.appendChild(botao(t('DOWNLOAD'), () => baixar(l)));

    if (state.me) {
      const fav = botao(state.favoritos.includes(l.id) ? '\u2605' : '\u2606',
        () => marcar(l, 'favorito'), state.favoritos.includes(l.id) ? 'ativo' : '');
      fav.setAttribute('aria-label', t('FAVORITO_TITLE'));
      acoes.appendChild(fav);

      const dep = botao(state.depois.includes(l.id) ? '\u25f7' : '\u2314',
        () => marcar(l, 'depois'), state.depois.includes(l.id) ? 'ativo' : '');
      dep.setAttribute('aria-label', t('DEPOIS_TITLE'));
      acoes.appendChild(dep);
    }

    if (l.mine || (state.me && state.me.mod)) {
      acoes.appendChild(botao(t('RENOMEAR'), () => renomear(l)));
      acoes.appendChild(botao(t('AUTOR_EDITAR'), () => trocarAutor(l)));
      acoes.appendChild(botao(l.isPublic ? t('PRIVADO_BTN') : t('PUBLICO_BTN'), () => alternar(l)));
      acoes.appendChild(botao(t('IMAGEM_EDITAR'), () => {
        state.imagemPara = l.id; $('troca-imagem').value = ''; $('troca-imagem').click();
      }));
      acoes.appendChild(botao(t('APAGAR'), () => apagar(l)));
    }
    card.appendChild(acoes);
    app.appendChild(card);
  }
  if (state.paginaFeed + 1 < state.totalPaginas) {
    app.appendChild(botao(t('PAGINA_SEGUINTE'), () => {
      state.paginaFeed++;
      carregar();
    }, 'largo'));
  }
}

async function preencherMetadadosMobile(arquivo, tituloInput, autorInput) {
  if (!arquivo || !state.token) return;
  const dados = new FormData();
  dados.append('arquivo', arquivo);
  try {
    const m = await api('/api/metadados', { method: 'POST', body: dados });
    let preenchido = false;
    if (m.titulo && !tituloInput.value) { tituloInput.value = m.titulo; preenchido = true; }
    if (m.autor && !autorInput.value) { autorInput.value = m.autor; preenchido = true; }
    if (preenchido) msg(t('METADADOS_PREENCHIDOS'));
  } catch (_) { /* sem metadados ou sem login */ }
}

function renderUpload(app) {
  const modos = el('div', 'upload-modos');
  const btnUnico = botao(t('UPLOAD_UNICO'), () => {
    state.uploadModo = 'unico';
    render();
  }, state.uploadModo === 'unico' ? 'primario' : '');
  const btnBatch = botao(t('UPLOAD_BATCH'), () => {
    state.uploadModo = 'batch';
    render();
  }, state.uploadModo === 'batch' ? 'primario' : '');
  modos.appendChild(btnUnico);
  modos.appendChild(btnBatch);
  app.appendChild(modos);

  if (!state.uploadModo) return;
  if (state.uploadModo === 'batch') return renderUploadBatch(app);

  app.appendChild(el('p', 'secao-titulo', t('NOVO_LIVRO')));

  const arquivo = el('input'); arquivo.type = 'file'; arquivo.id = 'arquivo'; arquivo.accept = '.txt,.md,.pdf,.epub,.mobi';
  const titulo = el('input'); titulo.type = 'text'; titulo.id = 'titulo'; titulo.maxLength = 120;
  const autor = el('input'); autor.type = 'text'; autor.id = 'autor-texto'; autor.maxLength = 120;
  const genero = el('input'); genero.type = 'text'; genero.id = 'genero'; genero.maxLength = 60;
  const serie = el('input'); serie.type = 'text'; serie.id = 'serie'; serie.maxLength = 80;
  const volume = el('input'); volume.type = 'text'; volume.id = 'volume'; volume.maxLength = 20;
  const ano = el('input'); ano.type = 'text'; ano.id = 'ano'; ano.maxLength = 10;
  const tags = el('input'); tags.type = 'text'; tags.id = 'tags'; tags.maxLength = 300;
  const descricao = el('textarea'); descricao.id = 'descricao'; descricao.rows = 4; descricao.maxLength = 300;
  const imagem = el('input'); imagem.type = 'file'; imagem.id = 'imagem'; imagem.accept = 'image/*';
  const publico = el('input'); publico.type = 'checkbox'; publico.id = 'publico'; publico.checked = true;
  const contador = el('small', 'contador', t('RESTANTES', 300));
  contador.id = 'descricao-contador';

  arquivo.addEventListener('change', () => preencherMetadadosMobile(arquivo.files[0], titulo, autor));
  app.appendChild(campo(t('ARQUIVO'), arquivo, t('FORMATOS')));
  app.appendChild(campo(t('TITULO'), titulo));
  app.appendChild(campo(t('AUTOR_TEXTO'), autor));
  app.appendChild(campo(t('GENERO'), genero));
  app.appendChild(campo(t('SERIE'), serie));
  app.appendChild(campo(t('VOLUME'), volume));
  app.appendChild(campo(t('ANO'), ano));
  app.appendChild(campo(t('TAGS'), tags));
  const campoDesc = campo(t('DESCRICAO'), descricao);
  campoDesc.insertBefore(contador, descricao);
  app.appendChild(campoDesc);
  app.appendChild(campo(t('IMAGEM'), imagem));

  const check = el('label', 'campo check');
  check.appendChild(publico);
  check.appendChild(el('span', null, t('PUBLICO')));
  check.htmlFor = 'publico';
  app.appendChild(check);

  descricao.addEventListener('input', () => {
    contador.textContent = t('RESTANTES', 300 - descricao.value.length);
  });

  const botoes = el('div', 'botoes-form');
  botoes.appendChild(botao(t('FAZER_UPLOAD'), () => fazerUpload(arquivo, titulo, autor, descricao, imagem, publico, genero, serie, volume, ano, tags), 'primario largo'));
  botoes.appendChild(botao(t('CANCELAR'), () => irPara('feed'), 'largo'));
  app.appendChild(botoes);
}

function renderUploadBatch(app) {
  app.appendChild(el('p', 'secao-titulo', t('BATCH_TITULO')));

  const arquivosInput = el('input');
  arquivosInput.type = 'file';
  arquivosInput.id = 'batch-arquivos-mobile';
  arquivosInput.accept = '.txt,.md,.pdf,.epub,.mobi';
  arquivosInput.multiple = true;

  const autorPadrao = el('input'); autorPadrao.type = 'text'; autorPadrao.id = 'batch-autor-mobile'; autorPadrao.maxLength = 120;
  const genero = el('input'); genero.type = 'text'; genero.id = 'batch-genero-mobile'; genero.maxLength = 60;
  const serie = el('input'); serie.type = 'text'; serie.id = 'batch-serie-mobile'; serie.maxLength = 80;
  const tags = el('input'); tags.type = 'text'; tags.id = 'batch-tags-mobile'; tags.maxLength = 300;
  const publico = el('input'); publico.type = 'checkbox'; publico.id = 'batch-publico-mobile'; publico.checked = true;

  app.appendChild(campo(t('BATCH_ARQUIVOS'), arquivosInput, t('BATCH_DICA')));
  app.appendChild(campo(t('BATCH_AUTOR_PADRAO'), autorPadrao));
  app.appendChild(campo(t('GENERO'), genero));
  app.appendChild(campo(t('SERIE'), serie));
  app.appendChild(campo(t('TAGS'), tags));

  const check = el('label', 'campo check');
  check.appendChild(publico);
  check.appendChild(el('span', null, t('PUBLICO')));
  check.htmlFor = 'batch-publico-mobile';
  app.appendChild(check);

  const listaHolder = el('div', 'batch-lista');
  app.appendChild(listaHolder);

  function desenharLista() {
    listaHolder.textContent = '';
    state.batchItens.forEach((item, idx) => {
      const card = el('div', 'batch-item');
      card.appendChild(el('div', 'batch-nome', item.file.name + ' (' + (item.file.size / 1024 / 1024).toFixed(1) + ' MB)'));

      const inpTitulo = document.createElement('input');
      inpTitulo.type = 'text'; inpTitulo.maxLength = 120; inpTitulo.placeholder = t('TITULO');
      inpTitulo.value = item.title; inpTitulo.disabled = item.estado === 'ok';
      inpTitulo.addEventListener('input', () => { item.title = inpTitulo.value; });

      const inpAutor = document.createElement('input');
      inpAutor.type = 'text'; inpAutor.maxLength = 120; inpAutor.placeholder = t('AUTOR_TEXTO');
      inpAutor.value = item.autor; inpAutor.disabled = item.estado === 'ok';
      inpAutor.addEventListener('input', () => { item.autor = inpAutor.value; });

      const rodape = el('div', 'batch-rodape');
      const stClass = item.estado === 'ok' ? 'ok' : (item.estado === 'erro' ? 'erro' : '');
      rodape.appendChild(el('span', 'batch-status ' + stClass, item.mensagem || t('BATCH_AGUARDANDO')));
      rodape.appendChild(botao(t('BATCH_REMOVER'), () => {
        state.batchItens.splice(idx, 1);
        desenharLista();
      }));

      card.appendChild(inpTitulo);
      card.appendChild(inpAutor);
      card.appendChild(rodape);
      listaHolder.appendChild(card);
    });
  }

  arquivosInput.addEventListener('change', async () => {
    const selecionados = Array.from(arquivosInput.files || []);
    if (!selecionados.length) return;
    for (const file of selecionados) {
      const formato = (file.name.split('.').pop() || '').toLowerCase();
      const nomeBase = file.name.replace(/\.[^.]+$/, '');
      const item = { file, formato, title: nomeBase.slice(0, 120), autor: '', estado: 'pendente', mensagem: t('BATCH_LENDO') };
      state.batchItens.push(item);
      desenharLista();
      if (!['txt', 'md', 'pdf', 'epub', 'mobi'].includes(formato)) {
        item.estado = 'erro'; item.mensagem = t('FORMATO_ERRADO'); desenharLista(); continue;
      }
      if (formato === 'txt' || formato === 'md') {
        try {
          const txt = await file.text();
          if ((txt.match(/\S+/g) || []).length < 300) {
            item.estado = 'erro'; item.mensagem = t('CURTO_TXT'); desenharLista(); continue;
          }
        } catch (_) { /* valida no servidor */ }
      }
      if (state.token && file.size <= 55 * 1024 * 1024) {
        try {
          const d = new FormData();
          d.append('arquivo', file);
          const m = await api('/api/metadados', { method: 'POST', body: d });
          if (m.titulo) item.title = m.titulo;
          if (m.autor) item.autor = m.autor;
        } catch (_) { /* segue */ }
      }
      item.estado = 'pronto';
      item.mensagem = t('BATCH_AGUARDANDO');
      desenharLista();
    }
    arquivosInput.value = '';
  });

  desenharLista();

  const botoes = el('div', 'botoes-form');
  const btnEnviar = botao(t('BATCH_ENVIAR'), async () => {
    if (!genero.value.trim()) return msg(t('FALTA_GENERO'));
    const candidatos = state.batchItens.filter((x) => x.estado !== 'ok' && ['txt', 'md', 'pdf', 'epub', 'mobi'].includes(x.formato));
    const pendentes = [];
    for (const item of candidatos) {
      if (item.estado === 'erro' && (item.mensagem === t('CURTO_TXT') || item.mensagem === t('FORMATO_ERRADO'))) continue;
      if (!(item.autor || autorPadrao.value).trim()) {
        item.estado = 'erro';
        item.mensagem = t('FALTA_AUTOR');
        continue;
      }
      pendentes.push(item);
    }
    desenharLista();
    if (!pendentes.length) return msg(candidatos.length ? t('FALTA_AUTOR') : t('BATCH_VAZIO'));
    btnEnviar.disabled = true;
    const lotes = [];
    let atual = []; let tam = 0;
    for (const item of pendentes) {
      if (atual.length >= 4 || (atual.length > 0 && tam + item.file.size > 25 * 1024 * 1024)) {
        lotes.push(atual); atual = []; tam = 0;
      }
      atual.push(item); tam += item.file.size;
    }
    if (atual.length) lotes.push(atual);

    let totalOk = 0;
    try {
      for (let li = 0; li < lotes.length; li++) {
        const lote = lotes[li];
        const dados = new FormData();
        const itensMeta = [];
        for (const item of lote) {
          item.estado = 'enviando';
          item.mensagem = t('BATCH_ENVIANDO');
          dados.append('arquivos', item.file);
          itensMeta.push({
            title: item.title,
            autor: item.autor || autorPadrao.value,
            genero: genero.value,
            serie: serie.value,
            tags: tags.value,
            lang: idiomaAtual,
            isPublic: publico.checked ? '1' : '0',
          });
        }
        dados.append('itens', JSON.stringify(itensMeta));
        dados.append('autor', autorPadrao.value);
        dados.append('genero', genero.value);
        dados.append('serie', serie.value);
        dados.append('tags', tags.value);
        dados.append('lang', idiomaAtual);
        dados.append('isPublic', publico.checked ? '1' : '0');
        desenharLista();

        try {
          const resp = await new Promise((resolve, reject) => {
            const xhr = new XMLHttpRequest();
            xhr.open('POST', API_BASE + '/api/livros/batch');
            xhr.setRequestHeader('Authorization', 'Bearer ' + state.token);
            xhr.upload.onprogress = (e) => {
              if (e.lengthComputable) msg(`[${li + 1}/${lotes.length}] ${t('ENVIANDO')} ${Math.round((e.loaded / e.total) * 100)}%`);
            };
            xhr.onload = () => {
              let d = {};
              try { d = JSON.parse(xhr.responseText); } catch (_) { /* vazio */ }
              if ((xhr.status >= 200 && xhr.status < 300) || (xhr.status === 400 && Array.isArray(d.resultados))) resolve(d);
              else reject(new Error(d.error || 'ERRO HTTP ' + xhr.status));
            };
            xhr.onerror = () => reject(new Error(t('FALHA_REDE')));
            xhr.send(dados);
          });
          for (const r of (resp.resultados || [])) {
            const item = lote[r.index];
            if (!item) continue;
            if (r.ok) { item.estado = 'ok'; item.mensagem = t('BATCH_OK'); totalOk++; }
            else { item.estado = 'erro'; item.mensagem = tErro(r.error || 'ERRO'); }
          }
        } catch (e) {
          for (const item of lote) { item.estado = 'erro'; item.mensagem = tErro(e.message); }
        }
        desenharLista();
      }
      msg(t('BATCH_RESUMO', totalOk, pendentes.length));
      if (totalOk > 0) await carregar();
    } finally {
      btnEnviar.disabled = false;
    }
  }, 'primario largo');
  botoes.appendChild(btnEnviar);
  botoes.appendChild(botao(t('CANCELAR'), () => irPara('feed'), 'largo'));
  app.appendChild(botoes);
}

function renderConta(app) {
  if (!state.me) {
    app.appendChild(el('p', 'dica', t('DICA_LOGIN')));

    const usuario = el('input'); usuario.type = 'text'; usuario.id = 'login-usuario'; usuario.maxLength = 24; usuario.autocomplete = 'username';
    const senha = el('input'); senha.type = 'password'; senha.id = 'senha-usuario'; senha.maxLength = 128; senha.autocomplete = 'current-password';
    app.appendChild(campo(t('LOGIN'), usuario));
    app.appendChild(campo(t('SENHA'), senha));

    const botoes = el('div', 'botoes-form');
    botoes.appendChild(botao(t('ENTRAR'), () => autenticar('/api/login', usuario, senha), 'primario largo'));
    botoes.appendChild(botao(t('CRIAR_CONTA'), () => autenticar('/api/register', usuario, senha), 'largo'));
    app.appendChild(botoes);
    app.appendChild(el('p', 'dica', t('SEM_RECUPERACAO')));
    setTimeout(() => usuario.focus(), 0);
    return;
  }

  app.appendChild(el('p', 'secao-titulo', t('TROCAR_SENHA')));
  const atual = el('input'); atual.type = 'password'; atual.id = 'senha-atual';
  const nova = el('input'); nova.type = 'password'; nova.id = 'senha-nova';
  app.appendChild(campo(t('SENHA_ATUAL'), atual));
  app.appendChild(campo(t('NOVA_SENHA'), nova));
  const botoes = el('div', 'botoes-form');
  botoes.appendChild(botao(t('CONFIRMAR'), () => trocarSenha(atual, nova), 'primario largo'));
  botoes.appendChild(botao(t('SAIR'), sair, 'largo'));
  app.appendChild(botoes);
}

function atualizarTemaMobile(area) {
  R.aplicarPreferencias(area, state.prefs);
  area.querySelectorAll('[data-tema]').forEach((b) => {
    b.classList.toggle('selecionado', b.dataset.tema === state.prefs.tema);
  });
  aplicarFiltroPdfMobile(area);
}

function urlPdfTemaMobile() {
  let url = state.conteudo.pdfUrl.replace(/&?(inverter|conforto)=1/g, '');
  if (state.prefs.tema === 'invertido') url += (url.includes('?') ? '&' : '?') + 'inverter=1';
  else if (state.prefs.tema === 'conforto') url += (url.includes('?') ? '&' : '?') + 'conforto=1';
  return url;
}

function aplicarFiltroPdfMobile(area) {
  if (state.modoPdfNativo && state.conteudo) {
    const iframe = area.querySelector('.leitor-iframe');
    const destino = urlPdfTemaMobile() + '#view=FitH&page=' + state.paginaPdf;
    if (iframe && iframe.src !== destino) iframe.src = destino;
  }
}

let indiceRotulosMobile = [];

function preencherIndiceMobile(area, rotulos, selecionado) {
  indiceRotulosMobile = rotulos;
  const holder = area.querySelector('.sumario-lista');
  if (!holder) return;
  const filtro = (area.querySelector('.busca-sumario')?.value || '').trim().toLowerCase();
  holder.textContent = '';
  rotulos.forEach((rotulo, i) => {
    if (filtro && !rotulo.toLowerCase().includes(filtro)) return;
    const b = botao(rotulo, () => {
      if (state.conteudo?.tipo === 'pdfjs') irParaPaginaPdfMobile(area, i + 1);
      else mostrarCapituloMobile(area, i);
      area.querySelector('.sumario').hidden = true;
    }, i === selecionado ? 'ativo' : null);
    holder.appendChild(b);
  });
}

function atualizarRodape(area) {
  const rodape = area.querySelector('.leitor-rodape');
  if (!rodape || !state.conteudo) return;
  let texto = state.conteudo.tipo === 'pdfjs'
    ? t('PAGINA', state.paginaPdf, state.conteudo.total)
      + ' · ' + t('PROGRESSO', Math.round((state.paginaPdf / state.conteudo.total) * 100))
    : t('PROGRESSO', Math.round(((state.indiceCapitulo + 1) / (state.conteudo.total || 1)) * 100));
  if (state.termoBusca) texto += ' · ' + t('RESULTADOS_BUSCA', state.totalOcorrencias);
  rodape.textContent = texto;
}

async function mostrarCapituloMobile(area, indice) {
  if (!state.conteudo || state.conteudo.tipo !== 'texto') return;
  const caps = state.conteudo.capitulos;
  if (typeof indice === 'number') state.indiceCapitulo = indice;
  state.indiceCapitulo = Math.max(0, Math.min(caps.length - 1, state.indiceCapitulo));
  const cap = caps[state.indiceCapitulo];
  const corpo = area.querySelector('.leitor-corpo');
  corpo.classList.remove('modo-pdf');
  corpo.hidden = false;
  await R.carregarCapitulo(cap);
  corpo.textContent = '';

  const doc = new DOMParser().parseFromString(cap.html, 'text/html');
  Array.from(doc.body.childNodes).forEach((n) => corpo.appendChild(document.importNode(n, true)));
  state.totalOcorrencias = R.destacarTermo(corpo, state.termoBusca);

  area.querySelector('.leitor-capitulo').hidden = false;
  const tituloCap = area.querySelector('.leitor-capitulo-titulo');
  if (tituloCap) tituloCap.textContent = t('CAPITULO', state.indiceCapitulo + 1, cap.titulo);
  preencherIndiceMobile(area, caps.map((c, i) => t('CAPITULO', i + 1, c.titulo)), state.indiceCapitulo);
  const ant = area.querySelector('.cap-anterior');
  const prox = area.querySelector('.cap-proximo');
  if (ant) ant.disabled = state.indiceCapitulo === 0;
  if (prox) prox.disabled = state.indiceCapitulo === caps.length - 1;
  enviarProgresso((state.indiceCapitulo + 1) / caps.length, 0);
  atualizarRodape(area);
  if (state.indiceCapitulo + 1 < caps.length) {
    R.carregarCapitulo(caps[state.indiceCapitulo + 1]).catch(() => {});
  }
}

async function mostrarPaginaPdfMobile(area, n) {
  if (!state.conteudo || state.conteudo.tipo !== 'pdfjs') return;
  state.paginaPdf = Math.max(1, Math.min(state.conteudo.total, n));
  const corpo = area.querySelector('.leitor-corpo');
  corpo.classList.add('modo-pdf');
  corpo.hidden = false;
  corpo.textContent = '';

  const folha = el('div', 'pdf-pagina');
  const canvas = el('canvas', 'pdf-canvas');
  const camada = el('div', 'textLayer');
  folha.appendChild(canvas); folha.appendChild(camada);
  corpo.appendChild(folha);

  try {
    await R.renderizarPdfPagina(state.conteudo.doc, state.paginaPdf, canvas, camada, state.escalaPdf);
    state.totalOcorrencias = R.destacarTermo(camada, state.termoBusca);
  } catch (e) {
    try { await state.conteudo.doc.cleanup(); } catch (_) { /* já limpo */ }
    usarPdfNativoMobile(area, state.livro);
    return;
  }

  area.querySelector('.leitor-capitulo').hidden = false;
  area.querySelector('.leitor-capitulo-titulo').textContent =
    t('PAGINA', state.paginaPdf, state.conteudo.total);
  preencherIndiceMobile(
    area,
    Array.from({ length: state.conteudo.total }, (_, i) => t('PAGINA', i + 1, state.conteudo.total)),
    state.paginaPdf - 1
  );
  area.querySelector('.cap-anterior').disabled = state.paginaPdf === 1;
  area.querySelector('.cap-proximo').disabled = state.paginaPdf === state.conteudo.total;
  aplicarFiltroPdfMobile(area);
  enviarProgresso(state.paginaPdf / state.conteudo.total, state.paginaPdf);
  atualizarRodape(area);
  corpo.scrollTop = 0;
}

function irParaPaginaPdfMobile(area, n) {
  if (state.modoPdfNativo) {
    state.paginaPdf = Math.max(1, Math.min(state.conteudo.total, n));
    const iframe = area.querySelector('.leitor-iframe');
    if (iframe) iframe.src = urlPdfTemaMobile() + '#view=FitH&page=' + state.paginaPdf;
    aplicarFiltroPdfMobile(area);
    area.querySelector('.leitor-capitulo-titulo').textContent =
      t('PAGINA', state.paginaPdf, state.conteudo.total);
    area.querySelector('.cap-anterior').disabled = state.paginaPdf === 1;
    area.querySelector('.cap-proximo').disabled = state.paginaPdf === state.conteudo.total;
    enviarProgresso(state.paginaPdf / state.conteudo.total, state.paginaPdf);
    atualizarRodape(area);
    return;
  }
  mostrarPaginaPdfMobile(area, n);
}

function usarPdfNativoMobile(area, livro) {
  state.modoPdfNativo = true;
  const corpo = area.querySelector('.leitor-corpo');
  corpo.hidden = true;
  let iframe = area.querySelector('.leitor-iframe');
  if (!iframe) {
    iframe = el('iframe', 'leitor-iframe');
    iframe.title = 'Leitor de PDF';
    area.insertBefore(iframe, area.querySelector('.leitor-rodape'));
  }
  iframe.hidden = false;
  iframe.src = urlPdfTemaMobile() + '#view=FitH&page=' + state.paginaPdf;

  const holder = area.querySelector('.leitor-pdf');
  if (holder) {
    holder.hidden = false;
    holder.textContent = '';
    const a = linkTexto(t('ABRIR_PDF'), urlPdfTemaMobile() + '#page=' + state.paginaPdf);
    a.target = '_blank';
    a.rel = 'noopener';
    holder.appendChild(a);
  }
  area.querySelector('.leitor-capitulo').hidden = false;
  area.querySelector('.leitor-capitulo-titulo').textContent =
    t('PAGINA', state.paginaPdf, state.conteudo.total);
  preencherIndiceMobile(
    area,
    Array.from({ length: state.conteudo.total }, (_, i) => t('PAGINA', i + 1, state.conteudo.total)),
    state.paginaPdf - 1
  );
  area.querySelector('.cap-anterior').disabled = state.paginaPdf === 1;
  area.querySelector('.cap-proximo').disabled = state.paginaPdf === state.conteudo.total;
  aplicarFiltroPdfMobile(area);
  enviarProgresso(state.paginaPdf / state.conteudo.total, state.paginaPdf);
  atualizarRodape(area);
}

function enviarProgresso(valor, pagina) {
  if (!state.token || !state.livro) return;
  clearTimeout(state.timerProgresso);
  state.timerProgresso = setTimeout(async () => {
    try {
      await api('/api/livros/' + encodeURIComponent(state.livro.id) + '/progresso', {
        method: 'POST', body: JSON.stringify({ progresso: valor, pagina: pagina || 0 }),
      });
    } catch (_) { /* progresso é detalhe */ }
  }, 900);
}

async function buscarNoLivroMobile(area) {
  if (!state.conteudo) return;
  const agulha = state.termoBusca.toLowerCase();
  if (!agulha) {
    state.totalOcorrencias = 0;
    if (state.conteudo.tipo === 'texto') mostrarCapituloMobile(area, state.indiceCapitulo);
    else await mostrarPaginaPdfMobile(area, state.paginaPdf);
    return;
  }
  if (state.conteudo.tipo === 'texto') {
    for (let idx = 0; idx < state.conteudo.capitulos.length; idx++) {
      const c = state.conteudo.capitulos[idx];
      await R.carregarCapitulo(c);
      const d = new DOMParser().parseFromString(c.html, 'text/html');
      if (d.body.textContent.toLowerCase().includes(agulha)) {
        await mostrarCapituloMobile(area, idx);
        return;
      }
    }
    await mostrarCapituloMobile(area, state.indiceCapitulo);
  } else {
    for (let p = 1; p <= state.conteudo.total; p++) {
      try {
        const pagina = await state.conteudo.doc.getPage(p);
        const texto = (await pagina.getTextContent()).items.map((x) => x.str).join(' ');
        if (texto.toLowerCase().includes(agulha)) { await irParaPaginaPdfMobile(area, p); return; }
      } catch (_) { /* segue */ }
    }
    msg(t('RESULTADOS_BUSCA', 0));
  }
}

async function carregarTrechosMobile(livro, holder) {
  if (!state.token || !holder) return;
  try {
    const lista = await api('/api/livros/' + encodeURIComponent(livro.id) + '/trechos');
    holder.textContent = '';
    holder.hidden = !lista.length;
    for (const trecho of lista) {
      const div = el('div', 'trecho');
      div.appendChild(el('div', null, '“' + trecho.texto + '”'));
      const meta = el('div', 'trecho-meta');
      meta.appendChild(document.createTextNode(
        (trecho.pagina ? t('PAGINA', trecho.pagina, state.conteudo?.total || trecho.pagina)
          : t('CAPITULO', trecho.capitulo + 1, '')) + ' · '
      ));
      meta.appendChild(botao(t('REMOVER'), async () => {
        try {
          await api('/api/trechos/' + encodeURIComponent(trecho.id), { method: 'DELETE' });
          msg(t('TRECHO_APAGADO'));
          carregarTrechosMobile(livro, holder);
        } catch (_) { /* segue */ }
      }));
      div.appendChild(meta);
      holder.appendChild(div);
    }
  } catch (_) { /* trechos são detalhe */ }
}

async function salvarTrechoMobile(livro) {
  const texto = (window.getSelection() || '').toString().trim();
  if (!texto) return msg('SELECIONE UM TRECHO.');
  try {
    await api('/api/livros/' + encodeURIComponent(livro.id) + '/trechos', {
      method: 'POST',
      body: JSON.stringify({
        texto,
        capitulo: state.indiceCapitulo,
        pagina: state.conteudo?.tipo === 'pdfjs' ? state.paginaPdf : 0,
        progresso: state.conteudo?.tipo === 'pdfjs' ? state.paginaPdf / state.conteudo.total
          : (state.indiceCapitulo + 1) / state.conteudo.total,
      }),
    });
    msg(t('TRECHO_SALVO'));
    window.getSelection().removeAllRanges();
    const holder = document.querySelector('.trechos-lista');
    carregarTrechosMobile(livro, holder);
  } catch (e) { msg(tErro(e.message), !e.status); }
}

async function montarLeitor(area, livro) {
  area.hidden = false;
  area.appendChild(el('p', 'secao-titulo', t('LEITOR')));

  const barra = el('div', 'leitor-barra');
  [['normal', 'TEMA_NORMAL'], ['conforto', 'TEMA_CONFORTO'], ['invertido', 'TEMA_INVERSO']]
    .forEach(([tema, chave]) => {
      const b = botao(t(chave), () => {
        state.prefs.tema = state.prefs.tema === tema ? 'normal' : tema;
        R.salvarPreferencias(state.prefs);
        atualizarTemaMobile(area);
      }, 'selecionado');
      b.dataset.tema = tema;
      barra.appendChild(b);
    });

  function ajustarFonte(delta) {
    if (state.conteudo && state.conteudo.tipo === 'pdfjs' && !state.modoPdfNativo) {
      const passo = delta > 0 ? 0.15 : -0.15;
      state.escalaPdf = Math.max(0.7, Math.min(2.5, Math.round((state.escalaPdf + passo) * 100) / 100));
      mostrarPaginaPdfMobile(area, state.paginaPdf);
      return;
    }
    state.prefs.tamanho = Math.max(13, Math.min(30, state.prefs.tamanho + delta));
    R.salvarPreferencias(state.prefs); R.aplicarPreferencias(area, state.prefs);
  }
  barra.appendChild(botao(t('FONTE_MENOR'), () => ajustarFonte(-2)));
  barra.appendChild(botao(t('FONTE_MAIOR'), () => ajustarFonte(2)));
  barra.appendChild(botao(t('MARCAR_TRECHO'), () => salvarTrechoMobile(livro)));

  const busca = el('input');
  busca.type = 'search';
  busca.placeholder = t('BUSCAR_NO_LIVRO');
  let timerBusca = null;
  busca.addEventListener('input', () => {
    state.termoBusca = busca.value.trim();
    clearTimeout(timerBusca);
    timerBusca = setTimeout(() => buscarNoLivroMobile(area), 400);
  });
  barra.appendChild(busca);
  barra.appendChild(el('span', 'contador', '[' + String(livro.formato || '').toUpperCase() + ']'));
  area.appendChild(barra);

  const navegacao = el('div', 'leitor-capitulo');
  navegacao.appendChild(el('span', 'leitor-capitulo-titulo', ''));
  const controles = el('span');
  const botaoSumario = botao(t('SUMARIO'), () => {
    const painel = area.querySelector('.sumario');
    painel.hidden = !painel.hidden;
    if (!painel.hidden) {
      const busca = area.querySelector('.busca-sumario');
      busca.value = '';
      preencherIndiceMobile(area, indiceRotulosMobile,
        state.conteudo?.tipo === 'pdfjs' ? state.paginaPdf - 1 : state.indiceCapitulo);
      busca.focus();
    }
  });
  controles.appendChild(botaoSumario);
  controles.appendChild(botao('<<', () => {
    if (state.conteudo?.tipo === 'pdfjs') irParaPaginaPdfMobile(area, state.paginaPdf - 1);
    else mostrarCapituloMobile(area, state.indiceCapitulo - 1);
  }, 'cap-anterior'));
  controles.appendChild(botao('>>', () => {
    if (state.conteudo?.tipo === 'pdfjs') irParaPaginaPdfMobile(area, state.paginaPdf + 1);
    else mostrarCapituloMobile(area, state.indiceCapitulo + 1);
  }, 'cap-proximo'));
  navegacao.appendChild(controles);
  navegacao.hidden = true;
  area.appendChild(navegacao);

  const sumario = el('div', 'sumario');
  sumario.hidden = true;
  const cabecalhoSumario = el('div', 'sumario-cabecalho');
  cabecalhoSumario.appendChild(el('b', null, t('SUMARIO')));
  cabecalhoSumario.appendChild(botao('×', () => { sumario.hidden = true; }));
  sumario.appendChild(cabecalhoSumario);
  const buscaSumario = el('input', 'busca-sumario');
  buscaSumario.type = 'search';
  buscaSumario.placeholder = t('BUSCAR_NO_LIVRO');
  buscaSumario.addEventListener('input', () => preencherIndiceMobile(area, indiceRotulosMobile,
    state.conteudo?.tipo === 'pdfjs' ? state.paginaPdf - 1 : state.indiceCapitulo));
  sumario.appendChild(buscaSumario);
  sumario.appendChild(el('div', 'sumario-lista'));
  area.appendChild(sumario);

  const corpo = el('div', 'leitor-corpo');
  area.appendChild(corpo);
  const pdfLink = el('div', 'leitor-pdf');
  pdfLink.hidden = true;
  area.appendChild(pdfLink);
  const rodape = el('div', 'leitor-rodape', '');
  area.appendChild(rodape);

  atualizarTemaMobile(area);
  corpo.appendChild(el('div', 'vazio', t('LIVRO_CARREGANDO')));
  const progressoReq = state.token
    ? api('/api/livros/' + encodeURIComponent(livro.id) + '/progresso').catch(() => ({ progresso: 0, pagina: 0 }))
    : Promise.resolve({ progresso: 0, pagina: 0 });
  let inicial = { progresso: 0, pagina: 0 };
  try {
    const [carregado, prog] = await Promise.all([
      R.carregar(livro, API_BASE, state.token),
      progressoReq,
    ]);
    state.conteudo = carregado;
    inicial = prog;
  } catch (e) {
    corpo.textContent = '';
    corpo.appendChild(el('div', 'vazio', t('ERRO_LEITURA', e.message)));
    return;
  }

  if (state.conteudo.palavras) {
    const tempo = document.querySelector('.tempo-leitura');
    if (tempo) tempo.textContent = ' · ' + t('MIN_LEITURA', Math.max(1, Math.round(state.conteudo.palavras / 200)));
  }

  if (state.conteudo.tipo === 'pdfjs') {
    await mostrarPaginaPdfMobile(area, Math.max(1, inicial.pagina || 1));
  } else {
    const cap = inicial.progresso > 0
      ? Math.min(state.conteudo.total - 1, Math.floor(inicial.progresso * state.conteudo.total)) : 0;
    await mostrarCapituloMobile(area, cap);
    let timer = null;
    corpo.addEventListener('scroll', () => {
      const maximo = corpo.scrollHeight - corpo.clientHeight;
      const fracao = maximo > 4 ? Math.min(1, corpo.scrollTop / maximo) : 1;
      clearTimeout(timer);
      timer = setTimeout(() => enviarProgresso((state.indiceCapitulo + fracao) / state.conteudo.capitulos.length, 0), 300);
    });
    if (inicial.progresso > 0) {
      requestAnimationFrame(() => {
        const maximo = corpo.scrollHeight - corpo.clientHeight;
        if (maximo > 4) corpo.scrollTop = maximo * Math.min(1, inicial.progresso);
      });
    }
  }
  await carregarTrechosMobile(livro, document.querySelector('.trechos-lista'));
}

async function renderLivro(app) {
  const partes = caminhos();
  const autorSlug = decodeURIComponent(partes[0] || '');
  const tituloSlug = decodeURIComponent(partes.slice(1).join('/'));
  state.autorSlug = autorSlug;
  const [resultado, info] = await Promise.all([api('/api/livros?lang=all'), api('/api/me')]);
  const livro = resultado.find((l) => R.slug(l.autor) === autorSlug && R.slug(l.title) === tituloSlug);
  if (!livro) {
    msg(t('SEM_LIVRO'));
    return;
  }
  state.livro = livro;
  state.me = info.user;
  state.favoritos = info.favoritos || [];
  state.depois = info.depois || [];

  const capas = el('div', 'capas');
  if (livro.image) {
    const img = el('img', 'capa');
    img.src = API_BASE + '/api/imagem/' + encodeURIComponent(livro.image);
    img.alt = livro.title;
    capas.appendChild(img);
  } else {
    capas.appendChild(el('div', 'sem-capa', t('SEM_IMAGEM')));
  }
  app.appendChild(capas);
  app.appendChild(el('h2', 'ep-titulo', livro.title));

  const autorLinha = el('p', 'ep-autor');
  autorLinha.appendChild(linkTexto(t('TEXTO_DE', livro.autor), urlAutor(livro.autor)));
  autorLinha.appendChild(document.createTextNode(' · ' + medida(livro)));
  if (livro.tempoLeitura) {
    const tempo = el('span', 'tempo-leitura', ' · ' + t('MIN_LEITURA', livro.tempoLeitura));
    autorLinha.appendChild(tempo);
  }
  app.appendChild(autorLinha);
  app.appendChild(el('div', 'ep-descricao', livro.description || t('SEM_DESCRICAO')));

  const area = el('div', 'leitor-area');
  area.hidden = true;
  app.appendChild(area);
  const trechos = el('div', 'trechos-lista');
  trechos.hidden = true;
  app.appendChild(trechos);
  await Promise.all([
    montarLeitor(area, livro),
    (async () => {
      const sequencia = resultado.filter((l) => R.slug(l.autor) === autorSlug).sort((a, b) => b.createdAt - a.createdAt);
      const i = sequencia.findIndex((l) => l.id === livro.id);
      const nav = el('div', 'ep-navegacao');
      if (i > 0) nav.appendChild(linkTexto(t('ULTIMO'), urlLivro(sequencia[i - 1])));
      if (i >= 0 && i < sequencia.length - 1) nav.appendChild(linkTexto(t('PROXIMO'), urlLivro(sequencia[i + 1])));
      app.appendChild(nav);

      if (state.me && (livro.mine || state.me.mod)) {
        const acoes = el('div', 'ep-acoes');
        acoes.appendChild(botao(t('TROCAR_IMG'), () => {
          state.imagemPara = livro.id; $('troca-imagem').value = ''; $('troca-imagem').click();
        }));
        if (livro.image) {
          acoes.appendChild(botao(t('REMOVER_IMG'), async () => {
            try {
              await api('/api/livros/' + encodeURIComponent(livro.id) + '/image', { method: 'DELETE' });
              msg(t('IMG_REMOVIDA')); carregar();
            } catch (e) { msg(tErro(e.message), !e.status); }
          }));
        }
        acoes.appendChild(botao(t('AUTOR_EDITAR'), async () => {
          const novo = prompt(t('NOVO_AUTOR'), livro.autor);
          if (!novo || !novo.trim()) return;
          try {
            await api('/api/livros/' + encodeURIComponent(livro.id), { method: 'PATCH', body: JSON.stringify({ autor: novo.trim() }) });
            location.href = urlLivro({ ...livro, autor: novo.trim() });
          } catch (e) { msg(tErro(e.message), !e.status); }
        }));
        if (state.me.mod) {
          acoes.appendChild(botao(t('APAGAR_LIVRO'), async () => {
            if (!confirm(t('APAGAR_LIVRO_CONFIRMA'))) return;
            try {
              await api('/api/livros/' + encodeURIComponent(livro.id), { method: 'DELETE' });
              location.href = urlInicio();
            } catch (e) { msg(tErro(e.message), !e.status); }
          }));
        }
        app.appendChild(acoes);
      }

      app.appendChild(el('p', 'secao-titulo', t('COMENTARIOS')));
      const contadorComentarios = el('p', 'dica');
      let campoCom = null;
      let botaoComentar = null;
      app.appendChild(contadorComentarios);
      const lista = el('div');
      app.appendChild(lista);

      async function carregarComentarios() {
        const dados = await api('/api/livros/' + encodeURIComponent(livro.id) + '/comments');
        const meus = dados.filter((c) => state.me && c.userLogin === state.me.login).length;
        contadorComentarios.textContent = t('COMENTARIO_LIMITE', meus);
        if (campoCom) campoCom.disabled = meus >= 2;
        if (botaoComentar) botaoComentar.disabled = meus >= 2;
        lista.textContent = '';
        if (dados.length === 0) {
          lista.appendChild(el('div', 'vazio', t('SEM_COMENTARIOS')));
          return;
        }
        for (const c of dados) {
          const div = el('div', 'comentario');
          const cab = el('div', 'cabecalho');
          cab.appendChild(linkTexto('@' + c.userLogin, urlAutor(c.userLogin), 'quem'));
          cab.appendChild(el('span', 'data', new Date(c.createdAt).toLocaleString(idiomaAtual === 'en' ? 'en-US' : idiomaAtual === 'es' ? 'es-ES' : 'pt-BR')));
          if (c.removivel) {
            cab.appendChild(botao(t('REMOVER'), async () => {
              try { await api('/api/comments/' + encodeURIComponent(c.id), { method: 'DELETE' }); await carregarComentarios(); }
              catch (e) { msg('', !e.status); }
            }));
          }
          div.appendChild(cab);
          div.appendChild(el('div', 'texto', c.texto));
          lista.appendChild(div);
        }
      }

      if (state.me) {
        campoCom = el('input'); campoCom.id = 'texto-comentario'; campoCom.type = 'text';
        campoCom.maxLength = 500; campoCom.placeholder = t('SEU_COMENTARIO');
        app.appendChild(campoCom);
        const enviar = botao(t('COMENTAR'), async () => {
          const texto = campoCom.value.trim();
          if (!texto) return msg(t('ESCREVA'));
          try {
            await api('/api/livros/' + encodeURIComponent(livro.id) + '/comments', {
              method: 'POST', body: JSON.stringify({ texto }),
            });
            campoCom.value = ''; await carregarComentarios(); msg(t('COMENTARIO_OK'));
          } catch (e) { msg(tErro(e.message), !e.status); }
        }, 'primario largo');
        botaoComentar = enviar;
        app.appendChild(enviar);
      } else {
        app.appendChild(el('p', 'dica', t('DICA_LOGIN')));
        app.appendChild(botao(t('ENTRAR'), () => irPara('conta'), 'primario largo'));
      }
      await carregarComentarios();
      app.appendChild(linkTexto(t('VOLTAR_FEED'), urlInicio(), 'voltar-feed'));
    })(),
  ]);
}

function baixar(l) {
  const sufixo = l.isPublic ? '' : '?token=' + encodeURIComponent(state.token);
  const a = el('a');
  a.href = API_BASE + '/api/livros/' + encodeURIComponent(l.id) + '/download' + sufixo;
  a.download = l.downloadName || l.title || 'livro';
  document.body.appendChild(a); a.click(); a.remove();
  msg(t('DOWNLOAD') + ': ' + l.title);
}

async function marcar(l, tipo) {
  try {
    const r = await api('/api/livros/' + encodeURIComponent(l.id) + '/marcador', {
      method: 'POST', body: JSON.stringify({ tipo }),
    });
    state.favoritos = r.favoritos || [];
    state.depois = r.depois || [];
    render();
  } catch (e) { msg(tErro(e.message), !e.status); }
}

async function renomear(l) {
  const novo = prompt(t('NOVO_TITULO'), l.title);
  if (!novo || !novo.trim()) return;
  try {
    await api('/api/livros/' + encodeURIComponent(l.id), { method: 'PATCH', body: JSON.stringify({ title: novo.trim() }) });
    msg(t('RENOMEADO')); carregar();
  } catch (e) { msg(tErro(e.message), !e.status); }
}

async function trocarAutor(l) {
  const novo = prompt(t('NOVO_AUTOR'), l.autor);
  if (!novo || !novo.trim()) return;
  try {
    await api('/api/livros/' + encodeURIComponent(l.id), { method: 'PATCH', body: JSON.stringify({ autor: novo.trim() }) });
    msg(t('AUTOR_ALTERADO')); carregar();
  } catch (e) { msg(tErro(e.message), !e.status); }
}

async function alternar(l) {
  try {
    await api('/api/livros/' + encodeURIComponent(l.id), { method: 'PATCH', body: JSON.stringify({ isPublic: !l.isPublic }) });
    msg(l.isPublic ? t('AGORA_PRIVADO') : t('AGORA_PUBLICO')); carregar();
  } catch (e) { msg(tErro(e.message), !e.status); }
}

async function apagar(l) {
  if (!confirm(t('APAGAR_CONFIRMA', l.title))) return;
  try {
    await api('/api/livros/' + encodeURIComponent(l.id), { method: 'DELETE' });
    msg(t('LIVRO_APAGADO')); carregar();
  } catch (e) { msg(tErro(e.message), !e.status); }
}

async function fazerUpload(arquivoInput, tituloInput, autorInput, descricaoInput, imagemInput, publicoInput, generoInput, serieInput, volumeInput, anoInput, tagsInput) {
  const arquivo = arquivoInput.files[0];
  const imagem = imagemInput.files[0];
  if (!arquivo) return msg(t('ESCOLHA_ARQUIVO'));
  if (!autorInput.value.trim()) return msg(t('FALTA_AUTOR'));
  if (!generoInput.value.trim()) return msg(t('FALTA_GENERO'));
  if (imagem && imagem.size > 1024 * 1024) return msg(t('IMG_GRANDE'));

  const formato = (arquivo.name.split('.').pop() || '').toLowerCase();
  if (!['txt', 'md', 'pdf', 'epub', 'mobi'].includes(formato)) return msg(t('FORMATO_ERRADO'));

  msg(t('LENDO'));
  if (formato === 'txt' || formato === 'md') {
    const conteudo = await arquivo.text();
    if ((conteudo.match(/\S+/g) || []).length < 300) return msg(t('CURTO_TXT'));
  }

  const dados = new FormData();
  dados.append('arquivo', arquivo);
  if (imagem) dados.append('imagem', imagem);
  dados.append('title', tituloInput.value);
  dados.append('autor', autorInput.value);
  dados.append('genero', generoInput.value);
  dados.append('serie', serieInput.value);
  dados.append('volume', volumeInput.value);
  dados.append('ano', anoInput.value);
  dados.append('tags', tagsInput.value);
  dados.append('description', descricaoInput.value);
  dados.append('isPublic', publicoInput.checked ? '1' : '0');
  dados.append('lang', idiomaAtual);
  dados.append('paginas', '1');

  msg(t('ENVIANDO'));
  try {
    await new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', API_BASE + '/api/livros');
      xhr.setRequestHeader('Authorization', 'Bearer ' + state.token);
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) msg(t('ENVIANDO') + ' ' + Math.round((e.loaded / e.total) * 100) + '%');
      };
      xhr.onload = () => {
        let d = {};
        try { d = JSON.parse(xhr.responseText); } catch (_) { /* vazio */ }
        if (xhr.status >= 200 && xhr.status < 300) resolve(d);
        else reject(new Error(d.error || 'ERRO HTTP ' + xhr.status));
      };
      xhr.onerror = () => reject(new Error(t('FALHA_REDE')));
      xhr.send(dados);
    });
    msg(t('PUBLICADO'));
    state.querUpload = false;
    irPara('feed');
    carregar();
  } catch (e) { msg(tErro(e.message), !e.status); }
}

async function autenticar(rota, usuarioInput, senhaInput) {
  const login = usuarioInput.value.trim();
  const senha = senhaInput.value;
  if (!login || !senha) return msg(t('PREENCHA'));
  try {
    const dados = await api(rota, { method: 'POST', body: JSON.stringify({ login, senha }) });
    state.token = dados.token;
    localStorage.setItem('tudolivros_token', state.token);
    if (rota === '/api/register' && dados.user) {
      state.me = dados.user;
      state.favoritos = [];
      state.depois = [];
    }
    msg(rota === '/api/register' ? t('CONTA_CRIADA') : t('LOGIN_OK'));
    if (state.querUpload) {
      state.querUpload = false;
      irPara('upload');
    } else {
      irPara('feed');
    }
    await carregar();
  } catch (e) {
    if (e.status === 401) msg(t('ERRO_LOGIN'));
    else if (e.status >= 400 && e.status < 500) msg(tErro(e.message));
    else msg('', true);
  }
}

async function trocarSenha(atualInput, novaInput) {
  const senhaAtual = atualInput.value;
  const novaSenha = novaInput.value;
  if (!senhaAtual || !novaSenha) return msg(t('PREENCHA_SENHA'));
  try {
    await api('/api/senha', { method: 'POST', body: JSON.stringify({ senhaAtual, novaSenha }) });
    msg(t('SENHA_TROCADA'));
    irPara('feed');
  } catch (e) { msg(tErro(e.message), !e.status); }
}

async function sair() {
  try { await api('/api/logout', { method: 'POST' }); } catch (_) { /* já saiu */ }
  state.token = ''; state.me = null; state.favoritos = []; state.depois = []; state.querUpload = false;
  localStorage.removeItem('tudolivros_token');
  msg(t('SAIDA'));
  irPara('feed');
  carregar();
}

$('btn-voltar').addEventListener('click', () => {
  if (state.view === 'livro') location.href = urlInicio();
  else irPara('feed');
});

$('titulo-app').addEventListener('click', () => { location.href = urlInicio(); });
$('titulo-app').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    location.href = urlInicio();
  }
});

document.querySelectorAll('#nav-inferior button').forEach((b) => {
  b.addEventListener('click', () => {
    const aba = b.dataset.aba;
    if (aba === 'upload' && !state.me) state.querUpload = true;
    irPara(aba);
    if (aba === 'feed' || aba === 'favoritos' || aba === 'depois') carregar();
  });
});

let timerBuscaFeed = null;
$('busca').addEventListener('input', () => {
  state.busca = $('busca').value.trim();
  state.paginaFeed = 0;
  clearTimeout(timerBuscaFeed);
  timerBuscaFeed = setTimeout(() => carregar(), 400);
});

$('troca-imagem').addEventListener('change', async () => {
  const arquivo = $('troca-imagem').files[0];
  const id = state.imagemPara;
  state.imagemPara = null;
  if (!arquivo || !id) return;
  if (arquivo.size > 1024 * 1024) return msg(t('IMG_GRANDE'));
  const dados = new FormData();
  dados.append('imagem', arquivo);
  try {
    await api('/api/livros/' + encodeURIComponent(id) + '/image', { method: 'POST', body: dados });
    msg(t('IMG_ATUALIZADA')); carregar();
  } catch (e) { msg(tErro(e.message), !e.status); }
});

$('btn-idioma').addEventListener('click', () => {
  $('menu-idioma').hidden = !$('menu-idioma').hidden;
  $('btn-idioma').setAttribute('aria-expanded', String(!$('menu-idioma').hidden));
});
document.querySelectorAll('.menu-idioma button').forEach((b) => {
  b.addEventListener('click', () => {
    const params = new URLSearchParams();
    params.set('lang', b.dataset.lang);
    if (noSite()) params.set('mobile', '1');
    if (state.view === 'livro' && state.livro) {
      params.set('ep', R.slug(state.livro.autor) + '/' + R.slug(state.livro.title));
    } else {
      const ep = new URLSearchParams(location.search).get('ep');
      if (ep) params.set('ep', ep);
      if (state.filtroAutor) params.set('autor', state.filtroAutor);
    }
    location.href = BASE_PATH + '/mobile.html?' + params.toString();
  });
});

(async function iniciar() {
  aplicarTraducao();
  await descobrirApi();
  carregar(true);
})();
