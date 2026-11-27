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
  $('btn-comentar').textContent = t('COMENTAR');
  $('comentarios-titulo').textContent = t('COMENTARIOS');
}

let livro = null;
let eu = null;
let prefs = R.lerPreferencias();
let conteudo = null;
let indiceCapitulo = 0;
let timerProgresso = null;

function atualizarBotoesTema() {
  $('tema-normal').classList.toggle('selecionado', prefs.tema === 'normal');
  $('tema-conforto').classList.toggle('selecionado', prefs.tema === 'conforto');
  $('tema-inverso').classList.toggle('selecionado', prefs.tema === 'invertido');
  $('tema-normal').title = t('TEMA_NORMAL');
  $('tema-conforto').title = t('CONFORTO_DICA');
  $('tema-inverso').title = t('INVERSO_DICA');
  R.aplicarPreferencias($('leitor-area'), prefs);
}

function salvarTema(tema) {
  prefs.tema = prefs.tema === tema ? 'normal' : tema;
  R.salvarPreferencias(prefs);
  atualizarBotoesTema();
}

function mostrarCapitulo(i) {
  if (!conteudo || conteudo.tipo !== 'texto' || !conteudo.capitulos.length) return;
  indiceCapitulo = Math.max(0, Math.min(conteudo.capitulos.length - 1, i));
  const cap = conteudo.capitulos[indiceCapitulo];
  const corpo = $('leitor-corpo');
  corpo.textContent = '';

  // O HTML já foi sanitizado no reader; ainda assim importamos via DOM.
  const doc = new DOMParser().parseFromString(cap.html, 'text/html');
  Array.from(doc.body.childNodes).forEach((n) => corpo.appendChild(document.importNode(n, true)));

  $('leitor-capitulo').hidden = conteudo.capitulos.length < 2;
  $('leitor-capitulo-titulo').textContent = t('CAPITULO', indiceCapitulo + 1, cap.titulo);
  $('cap-anterior').disabled = indiceCapitulo === 0;
  $('cap-proximo').disabled = indiceCapitulo === conteudo.capitulos.length - 1;
  corpo.scrollTop = 0;
  enviarProgresso(0);
  $('leitor-rodape').textContent = t('PROGRESSO', 0);
}

function enviarProgresso(valor) {
  if (!token || !livro) return;
  clearTimeout(timerProgresso);
  timerProgresso = setTimeout(async () => {
    try {
      await api('/api/livros/' + encodeURIComponent(livro.id) + '/progresso', {
        method: 'POST', body: JSON.stringify({ progresso: valor }),
      });
    } catch (_) { /* progresso é detalhe, não derruba a leitura */ }
  }, 900);
}

function configurarProgresso(inicial) {
  const corpo = $('leitor-corpo');
  const atualizar = () => {
    const maximo = corpo.scrollHeight - corpo.clientHeight;
    const pct = maximo > 4 ? Math.min(100, Math.round((corpo.scrollTop / maximo) * 100)) : 100;
    $('leitor-rodape').textContent = t('PROGRESSO', pct);
    enviarProgresso(pct / 100);
  };
  corpo.addEventListener('scroll', atualizar);
  if (inicial > 0) {
    requestAnimationFrame(() => {
      const maximo = corpo.scrollHeight - corpo.clientHeight;
      if (maximo > 4) corpo.scrollTop = maximo * Math.min(1, inicial);
    });
  }
}

async function configurarLeitor() {
  const area = $('leitor-area');
  area.hidden = false;
  $('leitor-mensagem')?.remove();
  $('leitor-formato').textContent = '[' + String(livro.formato || '').toUpperCase() + ']';
  atualizarBotoesTema();

  try {
    conteudo = await R.carregar(livro, API_BASE, token);
  } catch (e) {
    statusEp(t('ERRO_LEITURA', e.message), true);
    return;
  }

  if (conteudo.tipo === 'pdf') {
    // O corpo de texto fica vazio no PDF: esconde para nao deixar um bloco preto.
    $('leitor-corpo').hidden = true;
    const iframe = $('leitor-iframe');
    iframe.src = conteudo.pdfUrl;
    iframe.hidden = false;
    $('leitor-pdf').hidden = false;
    const abrir = $('abrir-pdf');
    abrir.href = conteudo.pdfUrl;
    abrir.textContent = t('ABRIR_PDF');
    $('leitor-rodape').textContent = livro.paginas ? t('PAGINAS', livro.paginas) : '';
    return;
  }

  $('leitor-corpo').hidden = false;
  mostrarCapitulo(0);
  let progressoInicial = 0;
  if (token) {
    try { progressoInicial = (await api('/api/livros/' + encodeURIComponent(livro.id) + '/progresso')).progresso || 0; }
    catch (_) { /*segue*/ }
  }
  configurarProgresso(progressoInicial);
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
  return t('PALAVRAS', l.palavras || 0);
}

async function main() {
  $('voltar').href = urlComIdioma(BASE_PATH + '/');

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
    if (livro.tempoLeitura) $('autor').appendChild(document.createTextNode(' · ' + t('MIN_LEITURA', livro.tempoLeitura)));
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
          location.reload();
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

    await configurarLeitor();
    await carregarComentarios();
  } catch (e) {
    statusEp('', !e.status);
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
$('fonte-menor').addEventListener('click', () => {
  prefs.tamanho = Math.max(13, prefs.tamanho - 2);
  R.salvarPreferencias(prefs); R.aplicarPreferencias($('leitor-area'), prefs);
});
$('fonte-maior').addEventListener('click', () => {
  prefs.tamanho = Math.min(30, prefs.tamanho + 2);
  R.salvarPreferencias(prefs); R.aplicarPreferencias($('leitor-area'), prefs);
});
$('cap-anterior').addEventListener('click', () => mostrarCapitulo(indiceCapitulo - 1));
$('cap-proximo').addEventListener('click', () => mostrarCapitulo(indiceCapitulo + 1));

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
window.addEventListener('unhandledrejection', () => statusEp('', true));

(async function iniciar() {
  await descobrirApi();
  aplicarTraducao();
  await main();
})();
