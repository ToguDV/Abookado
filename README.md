# Library — component sheet

Librería virtual (EPUB / PDF) como **lista de componentes aislados**, no como app montada.
React 19 + TypeScript + Vite + Tailwind 3, con tema claro y oscuro.

## Arrancar

```bash
npm install
npm run dev     # http://localhost:5173
npm run build   # tsc --noEmit && vite build
```

## Temas

- `ThemeToggle` (sol / luna) vive en el header y también aparece como specimen en `Frame`.
- El tema se aplica con la clase `dark` en `<html>`; los colores salen de variables CSS
  declaradas en `src/index.css` (`:root` y `.dark`). Los componentes no llevan `dark:` salvo
  en los tintes de superficies pequeñas (badges, buscador, navegación activa).
- Persiste en `localStorage` (`library-theme`). Si no hay elección guardada, respeta
  `prefers-color-scheme`. Un script inline en `index.html` fija el tema antes del primer
  pintado, así no hay destello claro.
- Las portadas y los lomos conservan su color de tapa en ambos temas: son "objetos", no
  superficies de interfaz.

| Token | Claro | Oscuro | Uso |
| --- | --- | --- | --- |
| `canvas` | `#EDE9DE` | `#141A14` | Fondo de la página |
| `paper` | `#FAF8F1` | `#1F261F` | Tarjetas y superficies |
| `shell` | `#F4F1E7` | `#1A211A` | Paneles, controles, stage |
| `page` | `#FAF8F1` | `#242C24` | Página del lector |
| `ink` | `#2B3127` | `#EDE8DA` | Texto principal |
| `ink-soft` | `#5C6653` | `#B9C0AF` | Texto secundario |
| `ink-muted` | `#626A5B` | `#9AA390` | Rótulos y metadatos |
| `line` | `#E1DAC9` | `#353D33` | Bordes y separadores |
| `accent` | `#4F5D43` | `#BED2BA` | Acento, foco, botón primario |
| `on-accent` | `#FAF8F1` | `#151B15` | Texto sobre `accent` |
| `danger` | `#8A5344` | `#E3B7A6` | Errores, acciones destructivas |
| `wash` | `#E6ECDC` | `#2A3329` | Hover de controles |
| `plank` | `#D7CBB2` | `#423C2E` | Frente del estante |
| `plank-top` | `#EBE4D3` | `#564F3C` | Canto superior del estante |
| `scrim` | `#2B3127` | `#050805` | Velo del modal |

## Paleta

Los cinco colores del brief se mantienen exactos en portadas, lomos y acentos de marca.

| Nombre | HEX | Uso |
| --- | --- | --- |
| Axolotl | `#6A7A5A` | Acento, lomos, marca |
| Morning Blue | `#8DAF9B` | Avatar, iconos suaves |
| Jet Stream | `#BED2BA` | Acento en oscuro, campos, progreso |
| Dark Vanilla | `#D7CBB2` | Estante, papel envejecido |
| Opal | `#AAC4BC` | Bordes, pistas de progreso |

En interfaz, el acento se profundiza a `#4F5D43` para cumplir contraste AA en claro, y sube a
Jet Stream en oscuro.

## Reglas visuales

- Sin degradados. Profundidad con sombras suaves y planos de color.
- Portadas generadas con la paleta (tipografía + un motivo lineal). Cero imágenes externas.
- Icono primero. Texto solo cuando es imprescindible: títulos, nombres de archivo, estados.
- Hover = elevación corta + sombra. Nada de animaciones largas ni rebotes.
- Foco visible en todo, trampa de foco y `Esc` en el modal, `prefers-reduced-motion` respetado.
- El estado seleccionado se rellena con `accent`, nunca se marca solo con color tenue.

## Componentes

La hoja muestra 37 specimens. `CoverArt`, `ProgressBar`/`ProgressRing` y `PreviewSheet` se ven
dentro de otros componentes y también se pueden usar por separado. `Badge` es el distintivo
genérico; `FileBadge` sigue siendo el de formatos de archivo. Las secciones 06–08
(`Primitives`, `Inputs`, `Overlays`) son el kit genérico, sin dependencias del dominio de libros.

| Componente | Archivo | Props principales |
| --- | --- | --- |
| `Wordmark` | `components/Wordmark.tsx` | `size` |
| `SidebarNav` | `components/SidebarNav.tsx` | `current`, `book`, `onNav` |
| `AvatarButton` | `components/AvatarButton.tsx` | `name` |
| `SegmentedTabs` | `components/SegmentedTabs.tsx` | `tabs`, `value`, `onChange` |
| `SearchField` | `components/SearchField.tsx` | `placeholder` |
| `FilterChips` | `components/FilterChips.tsx` | `items`, `value`, `onChange` |
| `ThemeToggle` | `components/ThemeToggle.tsx` | `className` |
| `BookCover` | `components/BookCover.tsx` | `book`, `progress`, `interactive`, `onClick` |
| `CoverArt` | `components/CoverArt.tsx` | `book`, `progress` (portada sin interacción) |
| `Shelf` | `components/Shelf.tsx` | `title`, `books`, `onOpen`, `progress`, `action` |
| `SpineShelf` | `components/SpineShelf.tsx` | `books`, `onOpen`, `initialId` |
| `ProgressBar` | `components/Progress.tsx` | `value` (0–1) |
| `ProgressRing` | `components/Progress.tsx` | `value`, `size`, `strokeWidth` |
| `ContinueReadingCard` | `components/ContinueReadingCard.tsx` | `book`, `onOpen` |
| `FileBadge` | `components/FileBadge.tsx` | `format`, `size` |
| `Dropzone` | `components/Dropzone.tsx` | `onFiles`, `forceDragging` |
| `UploadRow` | `components/UploadRow.tsx` | `name`, `format`, `progress`, `state`, `onCancel` |
| `BookPage` | `components/BookPage.tsx` | `book`, `number` |
| `ReaderToolbar` | `components/ReaderToolbar.tsx` | `page`, `pages`, `onPrev`, `onNext`, `bookmarked`, `onBookmark` |
| `PreviewSheet` | `components/PreviewSheet.tsx` | `book`, `compact`, `onClose`, `onExpand`, `keyboard` |
| `PreviewModal` | `components/PreviewModal.tsx` | `book`, `onClose` |
| `Button` | `components/Button.tsx` | `variant`, `icon` |
| `IconButton` | `components/Button.tsx` | `label`, `variant`, `size` |
| `Toast` | `components/Toast.tsx` | `message`, `onUndo` |
| `EmptyState` | `components/EmptyState.tsx` | `onUpload` |
| `Badge` | `components/Badge.tsx` | `tone`, `size`, `dot`, `icon` |
| `Kbd` | `components/Kbd.tsx` | `children` |
| `Divider` | `components/Divider.tsx` | `label`, `orientation` |
| `Card` | `components/Card.tsx` | `eyebrow`, `title`, `actions`, `footer` |
| `Alert` | `components/Alert.tsx` | `tone`, `title`, `action`, `onDismiss` |
| `Tooltip` | `components/Tooltip.tsx` | `label`, `side` |
| `Skeleton` | `components/Skeleton.tsx` | `variant` (`line`, `block`, `circle`, `cover`) |
| `TextField` | `components/TextField.tsx` | `label`, `hint`, `error`, `icon` |
| `Textarea` | `components/Textarea.tsx` | `label`, `hint`, `maxLength` |
| `Select` | `components/Select.tsx` | `label`, `options` |
| `Switch` | `components/Switch.tsx` | `label`, `description`, `checked`, `onChange` |
| `Checkbox` | `components/Checkbox.tsx` | `label`, `description`, `checked`, `onChange` |
| `RadioGroup` | `components/RadioGroup.tsx` | `label`, `options`, `value`, `onChange` |
| `DropdownMenu` | `components/DropdownMenu.tsx` | `label`, `trigger`, `items`, `align` |
| `Dialog` | `components/Dialog.tsx` | `open`, `title`, `description`, `onClose`, `footer` |

Composición de la hoja: `catalog/Specimen.tsx` (marco) y `catalog/Specimens.tsx` (demos con estado).
Los demos del kit genérico viven en `catalog/GenericSpecimens.tsx`.

## Datos y límites

- `lib/books.ts` tiene los 12 libros de ejemplo y los seis tonos de portada.
- La subida es **simulada**: `Dropzone` acepta `.epub` y `.pdf`, pero el progreso se genera en el
  catálogo con un temporizador. No hay parseo de archivos.
- La vista previa es **simulada**: páginas con barras de texto. No hay `pdf.js` ni `epub.js`.
- Para portadas reales: sustituye el contenido de `CoverArt` por `<img src={book.cover} />`
  manteniendo el `aspect-[2/3]` y el `ring` de la caja.

## Estructura

```
src/
  App.tsx                 hoja de componentes (índice sticky + secciones + toggle de tema)
  components/             37 componentes reutilizables
  catalog/                Specimen, Section, SpecimenGrid y demos con estado
    Specimens.tsx         demos de los componentes de libros
    GenericSpecimens.tsx  demos de Primitives, Inputs y Overlays
  lib/
    books.ts              mock + tonos de portada
    theme.tsx             ThemeProvider, useTheme
    useFocusTrap.ts       foco encerrado y Esc para Dialog y PreviewModal
    cn.ts
```
