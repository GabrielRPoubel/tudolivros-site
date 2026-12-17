'use strict';

// TUDOLIVROS — frontend sem framework, sem build, sem mistério.

const $ = (id) => document.getElementById(id);

const NO_PAGES = location.hostname.toLowerCase() === 'gabrielrpoubel.github.io'
  || location.pathname.startsWith('/tudolivros-site');
let API_BASES = NO_PAGES ? ['http://localhost:3001', 'http://127.0.0.1:3001'] : [''];
let API_BASE = API_BASES[0];
let TUNNEL_URL = '';
let TUNNEL_PROXY = '';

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
  } catch (_) { /* sem dados publicados: usa localhost */ }
  return { url: '', proxy: '' };
}

async function descobrirApi() {
  if (!NO_PAGES) return;
  const dados = await buscarTunnelDados();
  TUNNEL_URL = dados.url;
  TUNNEL_PROXY = dados.proxy;
  API_BASES = [];
  if (TUNNEL_PROXY) API_BASES.push(TUNNEL_PROXY);
  if (TUNNEL_URL) API_BASES.push(TUNNEL_URL);
  API_BASES.push('http://localhost:3001', 'http://127.0.0.1:3001');
  API_BASE = API_BASES[0];
}

const BASE_PATH = location.pathname.startsWith('/tudolivros-site') ? '/tudolivros-site' : '';

const state = {
  token: localStorage.getItem('tudolivros_token') || '',
  me: null,
  autores: [],
  contas: [],
  livros: [],
  favoritos: [],
  depois: [],
  filter: new URLSearchParams(location.search).get('autor') || null,
  modo: null,
  busca: '',
  ordemAsc: false,
  imagemPara: null,
  paginaFeed: 0,
  totalPaginas: 0,
  totalItens: 0,
  continuar: [],
};

function msg(texto, erro) {
  const el = $('status');
  el.textContent = erro ? t('INDISPONIVEL') : texto;
  el.style.color = erro ? '#ffffff' : '#b3b3b3';
}

async function api(caminho, opcoes = {}, revalidar = true) {
  const headers = Object.assign({}, opcoes.headers || {});
  if (state.token) headers.Authorization = 'Bearer ' + state.token;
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

function aplicarTraducao() {
  document.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
  document.querySelectorAll('[data-i18n-ph]').forEach((el) => { el.placeholder = t(el.dataset.i18nPh); });
  $('descricao-contador').textContent = t('RESTANTES', 300);
  document.querySelectorAll('#menu-idioma button').forEach((b) => {
    b.classList.toggle('ativo', b.dataset.lang === idiomaAtual);
  });
  document.documentElement.lang = idiomaAtual;
}

function slug(texto) {
  return String(texto || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
    .slice(0, 80) || 'livro';
}

function urlLivro(l) {
  return urlComIdioma(BASE_PATH + '/' + encodeURIComponent(slug(l.autor || 'desconhecido'))
    + '/' + encodeURIComponent(slug(l.title)));
}

function urlDoAutor(autor) {
  return urlComIdioma(BASE_PATH + '/?autor=' + encodeURIComponent(autor));
}

function no(tag, classe, texto) {
  const el = document.createElement(tag);
  if (classe) el.className = classe;
  if (texto !== undefined) el.textContent = texto;
  return el;
}

function link(texto, href, acao) {
  const a = no('a', null, texto);
  if (acao) {
    a.href = '#';
    a.addEventListener('click', (e) => { e.preventDefault(); acao(); });
  } else {
    a.href = href;
  }
  return a;
}

function medida(l) {
  if (l.paginas) return t('PAGINAS', l.paginas);
  if (l.palavras > 0) return t('PAGINAS', Math.max(1, Math.round(l.palavras / 250)));
  return t('SEM_PAGINAS');
}

async function carregar(inicial) {
  try {
    const lang = state.modo ? 'all' : idiomaAtual;
    const paginacao = state.modo ? '' : ('&page=' + state.paginaFeed + '&limit=20');
    const consulta = '?lang=' + lang
      + (state.filter ? '&autor=' + encodeURIComponent(state.filter) : '')
      + (state.busca ? '&q=' + encodeURIComponent(state.busca) : '')
      + paginacao;
    const pedidos = [
      api('/api/me'),
      api('/api/autores?lang=' + lang),
      api('/api/livros' + consulta),
      state.token ? api('/api/progressos').catch(() => {
        state.token = ''; localStorage.removeItem('tudolivros_token'); return [];
      }) : Promise.resolve([]),
    ];
    const [eu, autores, resultado, progressos] = await Promise.all(pedidos);
    if (eu.user && eu.user.mod) {
      try { state.contas = await api('/api/contas'); } catch (_) { state.contas = []; }
    } else {
      state.contas = [];
    }
    state.me = eu.user;
    state.favoritos = eu.favoritos || [];
    state.depois = eu.depois || [];
    state.autores = autores;
    if (Array.isArray(resultado)) {
      state.livros = resultado;
      state.totalPaginas = 1;
      state.totalItens = resultado.length;
    } else {
      state.livros = resultado.itens || [];
      state.totalPaginas = resultado.paginas || 0;
      state.totalItens = resultado.total || 0;
    }
    state.continuar = progressos.filter((p) => p.progresso > 0 && p.progresso < 1).slice(0, 1);
    renderAuth();
    renderAutores();
    renderContinuar();
    renderFeed();
    if (inicial && NO_PAGES) msg(state.me ? t('TERCEIROS') : t('CRIAR_CONTA_DICA'));
  } catch (e) {
    msg('', true);
    mostrarIndisponivel();
  }
}

function mostrarIndisponivel() {
  const usuarios = $('usuarios');
  if (usuarios) usuarios.textContent = t('SERVIDOR_OFF_DICA');
  const box = $('feed');
  if (!box) return;
  box.textContent = '';

  const aviso = document.createElement('div');
  aviso.className = 'aviso-servidor';
  aviso.appendChild(Object.assign(document.createElement('h3'), { textContent: t('SERVIDOR_OFF_TITULO') }));
  aviso.appendChild(Object.assign(document.createElement('p'), { textContent: t('SERVIDOR_OFF_DICA') }));
  if (NO_PAGES) {
    aviso.appendChild(Object.assign(document.createElement('p'), {
      textContent: 'API: ' + (API_BASES[0] || 'não descoberta'),
    }));
  }

  const links = document.createElement('div');
  links.className = 'aviso-links';
  [[t('ABRIR_LOCAL'), 'http://localhost:3001/'], [t('ABRIR_REDE'), 'http://127.0.0.1:3001/']]
    .forEach(([texto, href]) => {
      const a = document.createElement('a');
      a.textContent = texto;
      a.href = href;
      links.appendChild(a);
    });
  aviso.appendChild(links);

  const tentar = document.createElement('button');
  tentar.type = 'button';
  tentar.textContent = t('TENTAR');
  tentar.addEventListener('click', () => carregar());
  aviso.appendChild(tentar);
  box.appendChild(aviso);
}

function renderAuth() {
  const logado = !!state.me;
  $('campos-login').hidden = logado;
  $('botoes-login').hidden = logado;
  $('btn-sair').hidden = !logado;
  $('btn-trocar').hidden = !logado;
  $('btn-upload-panel').hidden = !logado;
  $('upload-panel').hidden = true;
  if (!logado) $('trocar-panel').hidden = true;

  $('btn-favoritos').classList.toggle('ativo', state.modo === 'favoritos');
  $('btn-depois').classList.toggle('ativo', state.modo === 'depois');

  $('quem').textContent = '';
  if (logado) {
    $('quem').appendChild(document.createTextNode(t('LOGADO_COMO')));
    $('quem').appendChild(link(state.me.login.toUpperCase(), urlDoAutor(state.me.login)));
    $('quem').appendChild(document.createTextNode(' '));
    if (state.me.mod) $('quem').appendChild(no('span', 'mod-tag', 'MOD'));
  }
}

function renderAutores() {
  const box = $('usuarios');
  box.textContent = '';
  const todos = link('>> ' + t('TODOS'), null, () => { state.filter = null; state.modo = null; carregar(); });
  todos.className = 'usuario' + (state.filter === null ? ' ativo' : '');
  box.appendChild(todos);

  if (state.autores.length === 0) {
    box.appendChild(no('span', null, '\n' + t('NINGUEM_POSTOU')));
    return;
  }
  for (const a of state.autores) {
    const linha = no('a', 'usuario' + (state.filter === a.autor ? ' ativo' : ''));
    linha.href = urlDoAutor(a.autor);
    linha.addEventListener('click', (e) => {
      e.preventDefault();
      state.filter = a.autor;
      state.modo = null;
      state.paginaFeed = 0;
      renderAuth();
      renderAutores();
      carregar();
    });
    linha.appendChild(document.createTextNode(a.autor + ' '));
    linha.appendChild(no('span', 'qtd', '[' + a.count + ']'));
    box.appendChild(linha);
  }

  if (state.me && state.me.mod && state.contas.length) {
    box.appendChild(no('div', null, '\n' + t('CONTAS')));
    for (const c of state.contas) {
      const apagar = link(t('APAGAR_CONTA') + ' ' + c.login, null, () => apagarConta(c));
      apagar.style.fontSize = '10px';
      box.appendChild(apagar);
    }
  }
}

function listaVisivel() {
  let lista = state.livros.slice();
  if (state.modo === 'favoritos') lista = lista.filter((l) => state.favoritos.includes(l.id));
  if (state.modo === 'depois') lista = lista.filter((l) => state.depois.includes(l.id));
  lista.sort((a, b) => state.ordemAsc ? a.createdAt - b.createdAt : b.createdAt - a.createdAt);
  return lista;
}

function renderContinuar() {
  const box = $('continuar');
  box.textContent = '';
  if (!state.continuar.length) return;
  const titulo = no('b', null, t('CONTINUAR_LENDO'));
  box.appendChild(titulo);
  for (const item of state.continuar) {
    const l = item.livro;
    const linha = no('div', 'continuar-item');
    linha.appendChild(link(l.title, urlLivro(l)));
    const pct = Math.round((item.progresso || 0) * 100);
    linha.appendChild(no('span', 'continuar-pct', ' ' + pct + '%'));
    const barra = no('div', 'continuar-barra');
    const preenchido = no('div', 'continuar-preenchido');
    preenchido.style.width = pct + '%';
    barra.appendChild(preenchido);
    linha.appendChild(barra);
    box.appendChild(linha);
  }
}

function renderGaleria(box, lista) {
  const galeria = no('div', 'galeria');
  for (const l of lista) {
    const card = no('div', 'galeria-item');
    const capaLink = link('', urlLivro(l));
    capaLink.target = '_blank';
    capaLink.rel = 'noopener';
    if (l.image) {
      const img = no('img', 'galeria-capa');
      img.src = API_BASE + '/api/imagem/' + encodeURIComponent(l.image);
      img.alt = l.title;
      capaLink.appendChild(img);
    } else {
      capaLink.appendChild(no('div', 'galeria-capa galeria-sem-capa', t('SEM_IMAGEM')));
    }
    card.appendChild(capaLink);
    const titulo = no('a', 'galeria-titulo', l.title);
    titulo.href = urlLivro(l);
    titulo.target = '_blank';
    titulo.rel = 'noopener';
    card.appendChild(titulo);
    card.appendChild(no('div', 'galeria-autor', '- ' + l.autor));
    const acoes = no('div', 'galeria-autor');
    const ler = link(t('LER'), urlLivro(l));
    ler.target = '_blank';
    ler.rel = 'noopener';
    acoes.appendChild(ler);
    acoes.appendChild(document.createTextNode(' · '));
    acoes.appendChild(link(t('DOWNLOAD'), null, () => baixar(l)));
    card.appendChild(acoes);
    galeria.appendChild(card);
  }
  box.appendChild(galeria);
}

function renderPaginacao() {
  const box = $('paginacao');
  box.textContent = '';
  if (state.totalPaginas <= 1) return;
  if (state.paginaFeed > 0) {
    box.appendChild(link(t('PAGINA_ANTERIOR'), null, () => {
      state.paginaFeed--; carregar();
    }));
    box.appendChild(document.createTextNode(' '));
  }
  box.appendChild(no('span', null, t('PAGINACAO', state.paginaFeed + 1, state.totalPaginas)));
  if (state.paginaFeed + 1 < state.totalPaginas) {
    box.appendChild(document.createTextNode(' '));
    box.appendChild(link(t('PAGINA_SEGUINTE'), null, () => {
      state.paginaFeed++; carregar();
    }));
  }
}

function renderFeed() {
  $('feed-titulo').textContent = '';
  renderPaginacao();
  const tituloFeed = state.modo === 'favoritos' ? t('FAVORITOS_TITULO')
    : state.modo === 'depois' ? t('VER_DEPOIS_TITULO')
      : state.filter ? t('FEED_DE', state.filter) : t('FEED_GERAL');
  $('feed-titulo').appendChild(no('b', null, tituloFeed));

  const ordem = $('ordem');
  ordem.textContent = '';
  ordem.appendChild(link(state.ordemAsc ? t('MAIS_NOVOS') : t('MAIS_ANTIGOS'), null, () => {
    state.ordemAsc = !state.ordemAsc;
    renderFeed();
  }));

  if (state.filter) {
    $('feed-titulo').appendChild(document.createTextNode(' '));
    $('feed-titulo').appendChild(link(t('VOLTAR_GERAL'), null, () => { state.filter = null; carregar(); }));
  }

  const lista = listaVisivel();
  $('busca-info').textContent = state.busca ? t('RESULTADOS', state.modo ? lista.length : state.totalItens) : '';
  const box = $('feed');
  box.textContent = '';

  if (lista.length === 0) {
    box.appendChild(no('div', 'vazio', t('VAZIO')));
    return;
  }

  if (state.modo === 'favoritos') {
    renderGaleria(box, lista);
    return;
  }

  const tabela = no('table', 'feed');
  const linhaCab = no('tr');
  for (const h of [t('COL_TITULO'), t('COL_LER'), t('COL_BAIXAR'), t('COL_MEDIDA')]) {
    linhaCab.appendChild(no('th', null, h));
  }
  const cab = no('thead');
  cab.appendChild(linhaCab);
  tabela.appendChild(cab);

  const corpo = no('tbody');
  for (const l of lista) {
    const tr = no('tr');
    const tdTitulo = no('td', 'titulo');
    const tituloLink = link(l.title, urlLivro(l));
    tituloLink.target = '_blank';
    tituloLink.rel = 'noopener';
    tdTitulo.appendChild(tituloLink);
    tdTitulo.appendChild(document.createTextNode(' '));
    tdTitulo.appendChild(link('- ' + l.autor, urlDoAutor(l.autor)));
    if (!l.isPublic) tdTitulo.appendChild(no('span', 'privado', ' ' + t('PRIVADO')));
    tdTitulo.appendChild(no('span', 'privado', ' [' + (l.formato || '').toUpperCase() + ']'));

    if (state.me) {
      const fav = no('a', 'marcador ' + (state.favoritos.includes(l.id) ? 'on' : 'off'),
        state.favoritos.includes(l.id) ? '★' : '☆');
      fav.href = '#';
      fav.title = t('FAVORITO_TITLE');
      fav.addEventListener('click', (e) => { e.preventDefault(); marcar(l, 'favorito'); });
      tdTitulo.appendChild(document.createTextNode(' '));
      tdTitulo.appendChild(fav);

      const dep = no('a', 'marcador ' + (state.depois.includes(l.id) ? 'on' : 'off'),
        state.depois.includes(l.id) ? '◷' : '◴');
      dep.href = '#';
      dep.title = t('DEPOIS_TITLE');
      dep.addEventListener('click', (e) => { e.preventDefault(); marcar(l, 'depois'); });
      tdTitulo.appendChild(document.createTextNode(' '));
      tdTitulo.appendChild(dep);
    }

    if (l.mine || (state.me && state.me.mod)) {
      const ctrls = no('span', 'controles');
      ctrls.appendChild(document.createTextNode(' '));
      ctrls.appendChild(link(t('RENOMEAR'), null, () => renomear(l)));
      ctrls.appendChild(document.createTextNode(' '));
      ctrls.appendChild(link(t('AUTOR_EDITAR'), null, () => trocarAutor(l)));
      ctrls.appendChild(document.createTextNode(' '));
      ctrls.appendChild(link(l.isPublic ? t('PRIVADO_BTN') : t('PUBLICO_BTN'), null, () => alternar(l)));
      ctrls.appendChild(document.createTextNode(' '));
      ctrls.appendChild(link(t('APAGAR'), null, () => apagar(l)));
      ctrls.appendChild(document.createTextNode(' '));
      ctrls.appendChild(link(t('IMAGEM_EDITAR'), null, () => escolherImagem(l)));
      tdTitulo.appendChild(ctrls);
    }
    tr.appendChild(tdTitulo);

    const tdLer = no('td');
    const ler = no('a', 'btn-acao', t('LER'));
    ler.href = urlLivro(l);
    ler.target = '_blank';
    ler.rel = 'noopener';
    tdLer.appendChild(ler);
    tr.appendChild(tdLer);

    const tdDownload = no('td');
    const baixarLink = no('a', 'btn-acao', t('DOWNLOAD'));
    baixarLink.href = '#';
    baixarLink.addEventListener('click', (e) => { e.preventDefault(); baixar(l); });
    tdDownload.appendChild(baixarLink);
    tr.appendChild(tdDownload);

    const tdMedida = no('td');
    tdMedida.appendChild(no('span', null, medida(l)));
    tr.appendChild(tdMedida);
    corpo.appendChild(tr);
  }
  tabela.appendChild(corpo);
  box.appendChild(tabela);
}

function baixar(l) {
  const sufixo = l.isPublic ? '' : '?token=' + encodeURIComponent(state.token);
  const a = document.createElement('a');
  a.href = API_BASE + '/api/livros/' + encodeURIComponent(l.id) + '/download' + sufixo;
  a.download = l.downloadName || l.originalName || l.title || 'livro';
  document.body.appendChild(a);
  a.click();
  a.remove();
  msg(t('DOWNLOAD') + ': ' + l.title);
}

async function marcar(l, tipo) {
  try {
    const r = await api('/api/livros/' + encodeURIComponent(l.id) + '/marcador', {
      method: 'POST', body: JSON.stringify({ tipo }),
    });
    state.favoritos = r.favoritos || [];
    state.depois = r.depois || [];
    renderFeed();
  } catch (e) { msg(tErro(e.message), !e.status); }
}

async function renomear(l) {
  const novo = prompt(t('NOVO_TITULO'), l.title);
  if (novo === null || !novo.trim()) return;
  try {
    await api('/api/livros/' + encodeURIComponent(l.id), { method: 'PATCH', body: JSON.stringify({ title: novo.trim() }) });
    msg(t('RENOMEADO'));
    carregar();
  } catch (e) { msg(tErro(e.message), !e.status); }
}

async function trocarAutor(l) {
  const novo = prompt(t('NOVO_AUTOR'), l.autor);
  if (novo === null || !novo.trim()) return;
  try {
    await api('/api/livros/' + encodeURIComponent(l.id), { method: 'PATCH', body: JSON.stringify({ autor: novo.trim() }) });
    msg(t('AUTOR_ALTERADO'));
    carregar();
  } catch (e) { msg(tErro(e.message), !e.status); }
}

async function alternar(l) {
  try {
    await api('/api/livros/' + encodeURIComponent(l.id), { method: 'PATCH', body: JSON.stringify({ isPublic: !l.isPublic }) });
    msg(l.isPublic ? t('AGORA_PRIVADO') : t('AGORA_PUBLICO'));
    carregar();
  } catch (e) { msg(tErro(e.message), !e.status); }
}

async function apagar(l) {
  if (!confirm(t('APAGAR_CONFIRMA', l.title))) return;
  try {
    await api('/api/livros/' + encodeURIComponent(l.id), { method: 'DELETE' });
    msg(t('LIVRO_APAGADO'));
    carregar();
  } catch (e) { msg(tErro(e.message), !e.status); }
}

function escolherImagem(l) {
  state.imagemPara = l.id;
  $('troca-imagem').value = '';
  $('troca-imagem').click();
}

async function trocarImagem() {
  const arquivo = $('troca-imagem').files[0];
  const id = state.imagemPara;
  state.imagemPara = null;
  if (!arquivo || !id) return;
  if (arquivo.size > 1024 * 1024) return msg(t('IMG_GRANDE'));
  const dados = new FormData();
  dados.append('imagem', arquivo);
  try {
    await api('/api/livros/' + encodeURIComponent(id) + '/image', { method: 'POST', body: dados });
    msg(t('IMG_ATUALIZADA'));
    carregar();
  } catch (e) { msg(tErro(e.message), !e.status); }
}

async function apagarConta(u) {
  if (!confirm(t('APAGAR_CONTA_CONFIRMA', u.login))) return;
  try {
    await api('/api/users/' + encodeURIComponent(u.id), { method: 'DELETE' });
    msg(t('CONTA_REMOVIDA'));
    carregar();
  } catch (e) { msg(tErro(e.message), !e.status); }
}

async function autenticar(rota) {
  const login = $('login').value.trim();
  const senha = $('senha').value;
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
    $('senha').value = '';
    renderAuth();
    msg(rota === '/api/register' ? t('CONTA_CRIADA') : t('LOGIN_OK'));
    await carregar();
  } catch (e) {
    if (e.status === 401) msg(t('ERRO_LOGIN'));
    else if (e.status >= 400 && e.status < 500) msg(tErro(e.message));
    else msg('', true);
  }
}

async function trocarSenha() {
  const atual = $('senha-atual').value;
  const nova = $('senha-nova').value;
  if (!atual || !nova) return msg(t('PREENCHA_SENHA'));
  try {
    await api('/api/senha', { method: 'POST', body: JSON.stringify({ senhaAtual: atual, novaSenha: nova }) });
    $('trocar-panel').hidden = true;
    $('senha-atual').value = '';
    $('senha-nova').value = '';
    msg(t('SENHA_TROCADA'));
  } catch (e) {
    if (e.status >= 400 && e.status < 500) msg(tErro(e.message));
    else msg('', true);
  }
}

async function sair() {
  try { await api('/api/logout', { method: 'POST' }); } catch (_) { /* já saiu */ }
  state.token = '';
  state.me = null;
  state.filter = null;
  state.modo = null;
  localStorage.removeItem('tudolivros_token');
  msg(t('SAIDA'));
  carregar();
}

function barra(pct) {
  const cheios = Math.round(pct / 5);
  return '[' + '█'.repeat(cheios) + '░'.repeat(20 - cheios) + ']';
}

function enviarComProgresso(formData, rota = '/api/livros', prefixo = '') {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', API_BASE + rota);
    xhr.setRequestHeader('Authorization', 'Bearer ' + state.token);
    xhr.upload.onprogress = (e) => {
      if (!e.lengthComputable) return;
      const pct = Math.round((e.loaded / e.total) * 100);
      const mb = (n) => (n / 1024 / 1024).toFixed(1);
      msg(`${prefixo}${t('ENVIANDO')} ${barra(pct)} ${pct}% (${mb(e.loaded)}/${mb(e.total)} MB)`);
    };
    xhr.onload = () => {
      let dados = {};
      try { dados = JSON.parse(xhr.responseText); } catch (_) { /* vazio */ }
      if (xhr.status >= 200 && xhr.status < 300 || xhr.status === 400 && Array.isArray(dados.resultados)) resolve(dados);
      else reject(new Error(dados.error || 'ERRO HTTP ' + xhr.status));
    };
    xhr.onerror = () => reject(new Error(t('FALHA_REDE')));
    xhr.send(formData);
  });
}

let cropEstado = null;

function abrirRecorte() {
  const arquivo = $('imagem').files[0];
  if (!arquivo || !arquivo.type.startsWith('image/')) return;
  const url = URL.createObjectURL(arquivo);
  const imagem = new Image();
  imagem.onload = () => {
    URL.revokeObjectURL(url);
    cropEstado = { imagem, escala: 1, x: 0, y: 0 };
    $('crop-zoom').value = '100';
    $('crop-box').hidden = false;
    desenharRecorte();
  };
  imagem.onerror = () => URL.revokeObjectURL(url);
  imagem.src = url;
}

function desenharRecorte() {
  if (!cropEstado) return;
  const canvas = $('crop-canvas');
  const ctx = canvas.getContext('2d');
  const larguraCanvas = canvas.width;
  const alturaCanvas = canvas.height;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, larguraCanvas, alturaCanvas);
  const { imagem, escala, x, y } = cropEstado;
  const base = Math.max(larguraCanvas / imagem.naturalWidth, alturaCanvas / imagem.naturalHeight) * escala;
  const largura = imagem.naturalWidth * base;
  const altura = imagem.naturalHeight * base;
  ctx.drawImage(imagem, (larguraCanvas - largura) / 2 + x, (alturaCanvas - altura) / 2 + y, largura, altura);
  ctx.strokeStyle = '#fff';
  ctx.strokeRect(0.5, 0.5, larguraCanvas - 1, alturaCanvas - 1);
}

function aplicarRecorte() {
  if (!cropEstado) return;
  // A4 em 96 DPI: 210 x 297 mm -> 794 x 1123 px (retrato).
  const saida = document.createElement('canvas');
  saida.width = 794; saida.height = 1123;
  const ctx = saida.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, saida.width, saida.height);
  const { imagem, escala, x, y } = cropEstado;
  const proporcaoX = saida.width / $('crop-canvas').width;
  const proporcaoY = saida.height / $('crop-canvas').height;
  const base = Math.max(saida.width / imagem.naturalWidth, saida.height / imagem.naturalHeight) * escala;
  const largura = imagem.naturalWidth * base;
  const altura = imagem.naturalHeight * base;
  ctx.drawImage(
    imagem,
    (saida.width - largura) / 2 + x * proporcaoX,
    (saida.height - altura) / 2 + y * proporcaoY,
    largura, altura
  );

  // JPEG mantém a capa A4 abaixo do limite de 1 MB.
  saida.toBlob((blob) => {
    const recortada = new File([blob], 'capa-recortada.jpg', { type: 'image/jpeg' });
    const transferencia = new DataTransfer();
    transferencia.items.add(recortada);
    $('imagem').files = transferencia.files;
    $('crop-box').hidden = true;
    msg(t('IMG_RECORTADA'));
  }, 'image/jpeg', 0.88);
}

async function preencherMetadados(arquivo) {
  if (!arquivo || !state.token) return;
  const dados = new FormData();
  dados.append('arquivo', arquivo);
  try {
    const m = await api('/api/metadados', { method: 'POST', body: dados });
    let preenchido = false;
    if (m.titulo && !$('titulo').value) { $('titulo').value = m.titulo; preenchido = true; }
    if (m.autor && !$('autor-texto').value) { $('autor-texto').value = m.autor; preenchido = true; }
    if (preenchido) msg(t('METADADOS_PREENCHIDOS'));
  } catch (_) { /* sem metadados ou sem login: segue sem preencher */ }
}

async function fazerUpload() {
  const arquivo = $('arquivo').files[0];
  const imagem = $('imagem').files[0];
  if (!arquivo) return msg(t('ESCOLHA_ARQUIVO'));
  if (!$('autor-texto').value.trim()) return msg(t('FALTA_AUTOR'));
  if (!$('genero').value.trim()) return msg(t('FALTA_GENERO'));
  if (imagem && imagem.size > 1024 * 1024) return msg(t('IMG_GRANDE'));

  const formato = (arquivo.name.split('.').pop() || '').toLowerCase();
  if (!['txt', 'md', 'pdf', 'epub', 'mobi'].includes(formato)) return msg(t('FORMATO_ERRADO'));

  msg(t('LENDO'));
  if (formato === 'txt' || formato === 'md') {
    const conteudo = await arquivo.text();
    const palavras = (conteudo.match(/\S+/g) || []).length;
    if (palavras < 300) return msg(t('CURTO_TXT'));
  }

  const dados = new FormData();
  dados.append('arquivo', arquivo);
  if (imagem) dados.append('imagem', imagem);
  dados.append('title', $('titulo').value);
  dados.append('autor', $('autor-texto').value);
  dados.append('genero', $('genero').value);
  dados.append('serie', $('serie').value);
  dados.append('volume', $('volume').value);
  dados.append('ano', $('ano').value);
  dados.append('tags', $('tags').value);
  dados.append('description', $('descricao').value);
  dados.append('isPublic', $('publico').checked ? '1' : '0');
  dados.append('lang', idiomaAtual);
  dados.append('paginas', '1');

  msg(t('ENVIANDO'));
  try {
    await enviarComProgresso(dados);
    $('arquivo').value = '';
    $('imagem').value = '';
    $('btn-recortar').hidden = true;
    $('crop-box').hidden = true;
    cropEstado = null;
    $('titulo').value = '';
    $('autor-texto').value = '';
    $('genero').value = '';
    $('serie').value = '';
    $('volume').value = '';
    $('ano').value = '';
    $('tags').value = '';
    $('descricao').value = '';
    $('descricao-contador').textContent = t('RESTANTES', 300);
    msg(t('PUBLICADO'));
    await carregar();
  } catch (e) { msg(tErro(e.message), !e.status); }
}

function abrirLista(tipo) {
  if (!state.me) return msg(t('PREENCHA'));
  state.modo = state.modo === tipo ? null : tipo;
  state.filter = null;
  state.paginaFeed = 0;
  renderAuth();
  renderFeed();
  carregar();
}

let batchItens = [];

function selecionarModoUpload(modo) {
  $('upload-unico-box').hidden = modo !== 'unico';
  $('upload-batch-box').hidden = modo !== 'batch';
  $('btn-modo-unico').classList.toggle('ativo', modo === 'unico');
  $('btn-modo-batch').classList.toggle('ativo', modo === 'batch');
}

function renderBatchLista() {
  const holder = $('batch-lista');
  if (!holder) return;
  holder.textContent = '';
  batchItens.forEach((item, idx) => {
    const row = no('div', 'batch-item');
    row.appendChild(no('div', 'batch-nome', item.file.name + ' (' + (item.file.size / 1024 / 1024).toFixed(1) + ' MB)'));

    const inpTitulo = document.createElement('input');
    inpTitulo.type = 'text';
    inpTitulo.maxLength = 120;
    inpTitulo.placeholder = t('TITULO');
    inpTitulo.value = item.title;
    inpTitulo.disabled = item.estado === 'ok';
    inpTitulo.addEventListener('input', () => { item.title = inpTitulo.value; });

    const inpAutor = document.createElement('input');
    inpAutor.type = 'text';
    inpAutor.maxLength = 120;
    inpAutor.placeholder = t('AUTOR_TEXTO');
    inpAutor.value = item.autor;
    inpAutor.disabled = item.estado === 'ok';
    inpAutor.addEventListener('input', () => { item.autor = inpAutor.value; });

    const stClass = item.estado === 'ok' ? 'ok' : (item.estado === 'erro' ? 'erro' : '');
    const st = no('span', 'batch-status ' + stClass, item.mensagem || t('BATCH_AGUARDANDO'));

    const btnRem = document.createElement('button');
    btnRem.type = 'button';
    btnRem.textContent = t('BATCH_REMOVER');
    btnRem.addEventListener('click', () => {
      batchItens.splice(idx, 1);
      renderBatchLista();
    });

    row.appendChild(inpTitulo);
    row.appendChild(inpAutor);
    row.appendChild(st);
    row.appendChild(btnRem);
    holder.appendChild(row);
  });
}

async function prepararArquivosBatch(fileList) {
  const arquivos = Array.from(fileList || []);
  if (!arquivos.length) return;
  for (const file of arquivos) {
    const formato = (file.name.split('.').pop() || '').toLowerCase();
    const nomeBase = file.name.replace(/\.[^.]+$/, '');
    const item = { file, formato, title: nomeBase.slice(0, 120), autor: '', estado: 'pendente', mensagem: t('BATCH_LENDO') };
    batchItens.push(item);
    renderBatchLista();

    if (!['txt', 'md', 'pdf', 'epub', 'mobi'].includes(formato)) {
      item.estado = 'erro';
      item.mensagem = t('FORMATO_ERRADO');
      renderBatchLista();
      continue;
    }
    if (formato === 'txt' || formato === 'md') {
      try {
        const txt = await file.text();
        if ((txt.match(/\S+/g) || []).length < 300) {
          item.estado = 'erro';
          item.mensagem = t('CURTO_TXT');
          renderBatchLista();
          continue;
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
      } catch (_) { /* segue com nome do arquivo */ }
    }
    item.estado = 'pronto';
    item.mensagem = t('BATCH_AGUARDANDO');
    renderBatchLista();
  }
  $('batch-arquivos').value = '';
}

function agruparEmLotes(itens) {
  const lotes = [];
  let atual = [];
  let tamanho = 0;
  for (const item of itens) {
    if (atual.length >= 4 || (atual.length > 0 && tamanho + item.file.size > 25 * 1024 * 1024)) {
      lotes.push(atual);
      atual = [];
      tamanho = 0;
    }
    atual.push(item);
    tamanho += item.file.size;
  }
  if (atual.length) lotes.push(atual);
  return lotes;
}

async function fazerUploadBatch() {
  if (!$('batch-genero').value.trim()) return msg(t('FALTA_GENERO'));
  const autorPadrao = $('batch-autor').value.trim();
  const candidatos = batchItens.filter((x) => x.estado !== 'ok' && ['txt', 'md', 'pdf', 'epub', 'mobi'].includes(x.formato));
  const pendentes = [];
  for (const item of candidatos) {
    if (item.estado === 'erro' && (item.mensagem === t('CURTO_TXT') || item.mensagem === t('FORMATO_ERRADO'))) continue;
    if (!(item.autor || autorPadrao).trim()) {
      item.estado = 'erro';
      item.mensagem = t('FALTA_AUTOR');
      continue;
    }
    pendentes.push(item);
  }
  renderBatchLista();
  if (!pendentes.length) return msg(candidatos.length ? t('FALTA_AUTOR') : t('BATCH_VAZIO'));

  const btn = $('btn-upload-batch');
  btn.disabled = true;
  let totalOk = 0;
  const lotes = agruparEmLotes(pendentes);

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
          autor: item.autor || $('batch-autor').value,
          genero: $('batch-genero').value,
          serie: $('batch-serie').value,
          tags: $('batch-tags').value,
          lang: idiomaAtual,
          isPublic: $('batch-publico').checked ? '1' : '0',
        });
      }
      dados.append('itens', JSON.stringify(itensMeta));
      dados.append('autor', $('batch-autor').value);
      dados.append('genero', $('batch-genero').value);
      dados.append('serie', $('batch-serie').value);
      dados.append('tags', $('batch-tags').value);
      dados.append('lang', idiomaAtual);
      dados.append('isPublic', $('batch-publico').checked ? '1' : '0');
      renderBatchLista();

      try {
        const resp = await enviarComProgresso(dados, '/api/livros/batch', `[${li + 1}/${lotes.length}] `);
        for (const r of (resp.resultados || [])) {
          const item = lote[r.index];
          if (!item) continue;
          if (r.ok) {
            item.estado = 'ok';
            item.mensagem = t('BATCH_OK');
            totalOk++;
          } else {
            item.estado = 'erro';
            item.mensagem = tErro(r.error || 'ERRO');
          }
        }
      } catch (e) {
        for (const item of lote) {
          item.estado = 'erro';
          item.mensagem = tErro(e.message);
        }
      }
      renderBatchLista();
    }
    msg(t('BATCH_RESUMO', totalOk, pendentes.length));
    if (totalOk > 0) await carregar();
  } finally {
    btn.disabled = false;
  }
}

function alternarUpload() {
  const abrir = $('upload-panel').hidden;
  $('upload-panel').hidden = !abrir;
  if (abrir) selecionarModoUpload(null);
}

$('btn-entrar').addEventListener('click', () => autenticar('/api/login'));
$('btn-criar').addEventListener('click', () => autenticar('/api/register'));
$('btn-sair').addEventListener('click', sair);
$('btn-upload').addEventListener('click', fazerUpload);
$('btn-upload-panel').addEventListener('click', alternarUpload);
$('btn-modo-unico').addEventListener('click', () => selecionarModoUpload('unico'));
$('btn-modo-batch').addEventListener('click', () => selecionarModoUpload('batch'));
$('batch-arquivos').addEventListener('change', () => prepararArquivosBatch($('batch-arquivos').files));
$('btn-upload-batch').addEventListener('click', fazerUploadBatch);
$('troca-imagem').addEventListener('change', trocarImagem);
$('btn-trocar').addEventListener('click', () => { $('trocar-panel').hidden = !$('trocar-panel').hidden; });
$('btn-cancela-senha').addEventListener('click', () => { $('trocar-panel').hidden = true; });
$('btn-confirmar-senha').addEventListener('click', trocarSenha);
$('btn-favoritos').addEventListener('click', () => abrirLista('favoritos'));
$('btn-depois').addEventListener('click', () => abrirLista('depois'));
let timerBuscaFeed = null;
$('busca').addEventListener('input', () => {
  state.busca = $('busca').value.trim();
  state.paginaFeed = 0;
  clearTimeout(timerBuscaFeed);
  timerBuscaFeed = setTimeout(() => carregar(), 400);
});
$('descricao').addEventListener('input', () => {
  $('descricao-contador').textContent = t('RESTANTES', 300 - $('descricao').value.length);
});

$('arquivo').addEventListener('change', () => preencherMetadados($('arquivo').files[0]));
$('imagem').addEventListener('change', () => {
  $('btn-recortar').hidden = !$('imagem').files[0];
  if ($('imagem').files[0]) abrirRecorte();
});
$('btn-recortar').addEventListener('click', abrirRecorte);
$('crop-aplicar').addEventListener('click', aplicarRecorte);
$('crop-cancelar').addEventListener('click', () => { $('crop-box').hidden = true; });
$('crop-zoom').addEventListener('input', () => {
  if (!cropEstado) return;
  cropEstado.escala = Number($('crop-zoom').value) / 100;
  desenharRecorte();
});

let arrastando = false;
let ultimoPonto = null;
$('crop-canvas').addEventListener('pointerdown', (e) => {
  if (!cropEstado) return;
  arrastando = true;
  ultimoPonto = { x: e.clientX, y: e.clientY };
  $('crop-canvas').setPointerCapture(e.pointerId);
});
$('crop-canvas').addEventListener('pointermove', (e) => {
  if (!arrastando || !cropEstado) return;
  cropEstado.x += e.clientX - ultimoPonto.x;
  cropEstado.y += e.clientY - ultimoPonto.y;
  ultimoPonto = { x: e.clientX, y: e.clientY };
  desenharRecorte();
});
$('crop-canvas').addEventListener('pointerup', () => { arrastando = false; });

$('btn-idioma').addEventListener('click', () => { $('menu-idioma').hidden = !$('menu-idioma').hidden; });
document.querySelectorAll('#menu-idioma button').forEach((b) => {
  b.addEventListener('click', () => {
    const destino = new URL(location.href);
    destino.searchParams.set('lang', b.dataset.lang);
    location.href = destino.toString();
  });
});

$('senha').addEventListener('keydown', (e) => { if (e.key === 'Enter') autenticar('/api/login'); });
$('login').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('senha').focus(); });

(async function iniciar() {
  const logoInicio = $('logo-inicio');
  if (logoInicio) {
    logoInicio.href = urlComIdioma(BASE_PATH + '/');
    logoInicio.addEventListener('click', (e) => {
      e.preventDefault();
      state.filter = null;
      state.modo = null;
      state.busca = '';
      state.paginaFeed = 0;
      if ($('busca')) $('busca').value = '';
      renderAuth();
      renderAutores();
      carregar();
    });
  }
  aplicarTraducao();
  await descobrirApi();
  api('/api/hits')
    .then((d) => { $('hits').textContent = d.hits; })
    .catch(() => { $('hits').textContent = '???'; });
  carregar(true);
})();
