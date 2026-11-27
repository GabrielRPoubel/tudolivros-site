# TUDOLIVROS — interface

Aqui está apenas a interface estática (HTML/CSS/JS) servida pelo GitHub Pages.

Senhas, metadados, textos, PDFs, EPUBs e MOBIs **não** estão neste repositório:
ficam no computador do autor, em `C:\Users\Gabriel\Documents\TUDOLIVROS-DADOS`.
O backend Express roda localmente na porta **3001** e esta página conversa com
ele via `http://localhost:3001` (ou pelo proxy/túnel, se um dia forem publicados).

## Testar no Pages

- Repositório público: `GabrielRPoubel/tudolivros-site`.
- Pages: branch `master`, raiz do repositório, sem domínio personalizado.
- Endereço de teste: `https://gabrielrpoubel.github.io/tudolivros-site/`.
- O servidor local precisa estar ligado na porta 3001 na mesma máquina.
- Não existe `CNAME`, túnel ativo nem Worker implantado nesta fase.

## Arquivos

| Arquivo | Função |
|---|---|
| `index.html` + `app.js` + `styles.css` | desktop: login, upload, feed por autor do texto |
| `mobile.html` + `mobile.js` + `mobile.css` | mobile: abas, cards, leitor, conta |
| `404.html` + `livro.js` | página do livro em `/autor/titulo` |
| `reader.js` | leitor de TXT/MD/PDF/EPUB/MOBI, temas e preferências |
| `i18n.js` | textos PT/ES/EN |
| `manifest.webmanifest`, `favicon.png` | PWA e ícone |

A descoberta da API tenta, nesta ordem: `proxy` → `url` do túnel → `localhost:3001`
→ `127.0.0.1:3001`, lendo `/tunnel-url.json` quando ele existir (aqui ele não existe).
