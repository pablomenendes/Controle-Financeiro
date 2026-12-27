# Logotipos das bandeiras — fontes

Imagens reais dos logotipos oficiais, baixadas do Wikimedia Commons em
2026-12-27 e conferidas visualmente (logo correto, fundo transparente ou
limpo, sem marca d'água). Os arquivos desta pasta são os originais baixados,
sem alteração.

Como o deploy do GitHub Pages publica apenas o `index.html`
(`.github/workflows/deploy-pages.yml`), as mesmas imagens vão embutidas no
`index.html` em data URI (base64), byte a byte iguais a estes arquivos —
`tests/card-visual.test.mjs` confere essa igualdade. Para trocar uma imagem,
substitua o arquivo aqui e regenere o data URI correspondente no
`index.html` (mapa `CARD_BRAND_IMAGES`).

| Bandeira | Arquivo | Fonte (Wikimedia Commons) |
| --- | --- | --- |
| Visa | `visa.svg` | https://commons.wikimedia.org/wiki/File:Visa_Inc._logo_(2021%E2%80%93present).svg |
| Mastercard | `mastercard.svg` | https://commons.wikimedia.org/wiki/File:Mastercard_2019_logo.svg |
| Elo | `elo.svg` | https://commons.wikimedia.org/wiki/File:Logotipo_da_Elo.svg |
| Amex | `amex.svg` | https://commons.wikimedia.org/wiki/File:American_Express_logo_(2018).svg |
| Hipercard | `hipercard.svg` | https://commons.wikimedia.org/wiki/File:Hipercard_logo.svg |

Os logotipos são marcas registradas de suas respectivas empresas; aqui são
usados apenas para identificar a bandeira do cartão do próprio usuário.
