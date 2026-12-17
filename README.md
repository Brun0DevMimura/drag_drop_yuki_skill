# Drop Editor

Editor visual plug-and-play para calibrar posicionamento, tamanho, tipografia, camadas (`z-index`), frames e animações diretamente no navegador — sem depender de servidor externo.

## Instalação rápida em qualquer projeto

1. Copie a pasta `drop-editor/` para a raiz (ou `public/`) do seu projeto.
2. Adicione esta linha antes do `</body>` no seu HTML:

```html
<script src="./drop-editor/drop-editor.js" defer></script>
```

3. Recarregue a página e clique em **ARRASTAR: OFF** (ou aperte `Alt+D`, ou abra com `?drag=1`).

---

## Como usar

### Mover e redimensionar
- **Arrastar**: clique e arraste qualquer elemento HTML visível, marca d'água (`.giant-word`, `.footer-wordmark`) ou pop-out 3D (`.backdrop-pop`, `.eclipse-pop`).
- **Ajuste fino pelo teclado**: use as setas **`↑ ↓ ← →`** para mover de `1px` em `1px`, ou **`Shift + Setas`** para mover de `10px` em `10px`.
- **Redimensionar sem distorcer**:
  - **Alça ciano direita**: altera apenas a largura (`width`).
  - **Alça ciano inferior**: altera apenas a altura (`height`).
  - **Bolinha rosa (canto inferior direito)**: altera largura e altura livremente (segure `Shift` ou use em pop-outs para escala proporcional).
- **Escala proporcional**: use **`−` / slider / `+`** na barra (`30%` a `220%`).

### Multi-seleção e alinhamento
- Segure **`Shift + Clique`** (ou `Ctrl + Clique`) para selecionar vários elementos.
- Arraste o grupo inteiro junto ou use os botões de alinhamento que aparecem na barra: **Esquerda (`⫤`)**, **Centro H (`⫦`)**, **Direita (`⫥`)**, **Topo (`⊤`)**, **Centro V (`┼`)**, **Base (`⊥`)** e **Distribuir H (`↔`)**.

### Texto, Camadas (`z-index`) e Labels
- **Tamanho da fonte (`A−` / `A+`)**: altera o `font-size` de `1px` em `1px` (`Shift + Clique` para `±4px`).
- **Editar texto inline (`T`)**: edita o texto diretamente na tela e registra `TEXTO DE -> PARA`.
- **Camadas (`Z−` / `Z:N (Xc)` / `Z+`)**: sobe ou desce o `z-index` do elemento selecionado. Clique no botão **`Z:N (Xc)`** para abrir o **dropdown de todas as camadas** e selecionar qualquer elemento (mesmo atrás de outros).
- **Labels (`🏷 LABELS`)**: liga/desliga as etiquetas rosa dos elementos na tela.

### Animações (`✨ ANIMAR`) e Direção Visual
- **`✨ ANIMAR`**: abre o mini-painel do elemento selecionado mostrando a **animação atual detectada (`ATUAL: ...`)**, permite **combinar múltiplos efeitos** (*Fade In, Slide Up/Left/Right, Scale Pop, Blur In, Float suave*), escolher o gatilho (`scroll`, `load`, `hover`, `loop`), ajustar **Duração** e **Delay**, testar ao vivo com **`▶ PLAY`** e salvar no `DE -> PARA`.
- **Ações rápidas (`Ação…`)**: marca uma intenção de design (*Polish, Bolder, Quieter, Layout, Typeset, Colorize, Distill*) no elemento.
- **Notas (`💬`)**, **Steer global (`🧭 STEER`)** e **Desenho livre (`✏`)**: adicione notas por elemento, instruções gerais para a página ou rabisque setas/marcações na tela.

### Frames, Barra Móvel e Histórico
- **Barra de ferramentas unificada**: arraste pelo ícone **`⋮⋮`** para mover a barra pela tela e puxe o canto inferior direito para redimensioná-la. O status ao vivo de frames/scroll (`BG: ...% (F.../...) | POP: ...`) fica integrado na própria barra.
- **Scrubber de frames (`◀` / slider / `▶` / `AUTO`)**: avance/volte frames do fundo (`BG`) ou do pop-out selecionado (`POP`).
- **Desfazer / Refazer**: botões **`↩` / `↪`** ou `Ctrl+Z` / `Ctrl+Y` (`Ctrl+Shift+Z`), com até 60 passos.

### Exportar e aplicar no código
1. Clique em **COPIAR CSS** — o editor copia para a área de transferência e abre uma janela com o snapshot completo:
   - **Viewport e breakpoint** detectados automaticamente (`desktop`, `laptop`, `tablet`, `mobile`)
   - Bloco **`DE -> PARA`** contendo apenas o que foi alterado (posição, tamanho, fonte, `z-index`, texto, animação, notas e frames)
   - Regras CSS agrupadas por `@media`
   - Referência espacial (somente leitura) dos demais elementos visíveis na tela
2. Cole o snapshot no chat para aplicar no código real e clique em **RESETAR** antes de recarregar a página.

---

## Remover antes de publicar
Remova a tag `<script src="./drop-editor/drop-editor.js" defer></script>` do HTML (e apague a pasta `drop-editor/` se desejar).
"# drag_drop_yuki_skill" 
