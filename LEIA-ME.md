# C64 Paint

Editor de telas de Commodore 64 para macOS, nos modos **multicolor** (160×200) e **hi-res** (320×200), com as restrições reais de cor do VIC-II aplicadas enquanto você desenha.

## Como compilar (uma vez)

1. Instale as ferramentas de linha de comando da Apple, se ainda não tiver:
   `xcode-select --install`
2. No Terminal, dentro desta pasta:
   `./build.sh` (ou `./build.sh universal` para gerar um app que roda em Apple Silicon e Intel)
3. O app é gerado em `build/C64 Paint.app`. Arraste-o para Aplicativos.

Requer macOS 11 ou mais recente. O app é assinado localmente (ad-hoc), então abre sem aviso no Mac em que foi compilado. Se você copiá-lo para outro Mac, abra-o pela primeira vez com clique direito → Abrir.

Também dá para testar sem compilar: abra `web/index.html` no Safari ou no Chrome. Nesse caso os arquivos são salvos na pasta Downloads.

## Formatos

| Formato | Abrir | Salvar | Observações |
|---|---|---|---|
| Koala Painter (.koa/.kla) | ✓ | ✓ | Multicolor; 10003 bytes, carrega em $6000 |
| OCP Art Studio (.art/.aas/.hpi) | ✓ | ✓ | Hi-res; 9009 bytes, carrega em $2000 (guarda a cor da borda) |
| PNG | ✓ | ✓ (exportar) | Escala 1×–4×, com ou sem borda |
| JPG | ✓ | — | Só para importar e converter |

**PNG sem perdas:** um PNG que já é uma tela C64 é importado exatamente, pixel a pixel, sem passar pelo conversor. Isso vale para 320×200 ou um múltiplo inteiro, ou 384×272 com borda, usando as cores exatas de uma das paletas (Colodore, Pepto ou VICE). O programa detecta sozinho o modo, a paleta e a cor de fundo. Os PNGs exportados por ele voltam idênticos.

**Por que não salvar em JPG:** a compressão JPG cria cores intermediárias e borrões nas bordas, então os pixels deixam de ser cores exatas do C64 e a informação de bloco se perde. Por isso o JPG serve só como imagem de origem para o conversor.

**Koala é só multicolor.** As telas hi-res são salvas em Art Studio. Para passar uma tela de um modo para o outro, use *Converter modo…*.

## Conversor de imagens

Ao abrir um PNG ou JPG comum, abre-se uma prévia ao vivo com estes ajustes:

- modo (multicolor ou hi-res);
- enquadramento (ajustar, preencher ou esticar);
- pontilhamento: nenhum, Bayer 4×4, Bayer 8×8, Floyd–Steinberg ou Atkinson, com controle de intensidade;
- brilho, contraste e saturação;
- paleta de referência;
- cor de fundo automática ou fixa;
- exclusão de cores específicas.

As cores de cada bloco são escolhidas levando em conta as misturas que o pontilhado consegue produzir. O pontilhado também nunca sai das cores permitidas no bloco, então o resultado já é uma tela válida e editável.

## Ferramentas e atalhos

| Ferramenta | Tecla |
|---|---|
| Lápis | B |
| Borracha (fundo no multicolor, secundária no hi-res) | E |
| Linha (⇧ = 0°/45°/90°) | L |
| Retângulo / cheio (⇧ = quadrado) | R / ⇧R |
| Elipse / cheia (⇧ = círculo) | C / ⇧C |
| Balde de tinta | F |
| Conta-gotas (ou ⌥+clique) | K |
| Trocar cor só dentro do bloco | W |
| Seleção → ⌘C / ⌘X / ⌘V (cola como pincel) | S |
| Espelhar o pincel colado | X / Y |
| Tamanho do pincel | 1–4 |
| Inverter cores primária e secundária | X |
| Zoom (ou ⌘ + rolagem) | + / − |
| Grade de pixels / de blocos | G / ⇧G |
| Desfazer / refazer (150 níveis) | ⌘Z / ⇧⌘Z |

O botão esquerdo pinta com a cor primária e o direito com a secundária. O painel lateral mostra as cores do bloco sob o cursor. A opção *Blocos cheios* destaca os blocos que já estão no limite de cores.

**Conflito de cor:** quando um bloco já está no limite (fundo + 3 cores no multicolor, 2 cores no hi-res), a nova cor substitui uma das cores do bloco inteiro. Por padrão sai a cor menos usada, o que preserva o desenho. Também é possível escolher substituir a cor que está sob o pincel.

## Estrutura

- `web/c64core.js`: formatos, restrições do VIC-II e conversor (sem dependências)
- `web/app.js`, `index.html`, `style.css`: a interface
- `mac/main.swift`: janela nativa (WebKit), menus, painéis de abrir e salvar, aviso de alterações não salvas e "Abrir com…" no Finder
