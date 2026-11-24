# Faltantes — Library component sheet

Auditoría de huecos sobre los **47 specimens** actuales (37 cuando se hizo la auditoría;
`src/components/`, `src/catalog/`, `README.md`). Complementa al `README.md`: aquel documenta lo
que existe, este lista lo que falta, por qué falta y con qué contrato debería añadirse.

- **Método**: lectura de los specimens del catálogo (37 en la auditoría original; 47 tras
  cerrar 10 de los huecos), `src/lib/*`, `src/index.css`, `tailwind.config.js`,
  `scripts/check-tokens.mjs`, `index.html` y el estado de tooling del repo.
- **Prioridades**
  - **P0** — rompe un flujo completo del producto (leer, organizar, confirmar, avisar).
  - **P1** — necesario para que el kit sea usable y consistente.
  - **P2** — casos límite, pulido y cobertura.
- **Esfuerzo**: `S` ≤ 1 h · `M` media jornada · `L` ≥ 1 día.

> **Estado**: 10 de los 54 componentes nuevos están implementados — `A1`, `A2`, `A3`, `C1`,
> `C3`, `D2`, `E1`, `E2`, `G1`, `G2` — y el Hito 1 queda a falta de `C9` (tokens de icono).
> Quedan 44 componentes. También se resolvieron tres mejoras de la tabla I: tonos, temporizador
> y acción etiquetable en `Toast`; props (`icon`/`title`/`description`/`action`) en `EmptyState`;
> y foco inicial configurable en `Dialog` vía `[data-autofocus]`. `useControllableState` y
> `usePersistentState` cubren parte de `H5`/`H13`. Ver el `README.md` para las APIs y los specimens.

## Resumen

| Bloque | P0 | P1 | P2 | Total | Hecho |
| --- | --- | --- | --- | --- | --- |
| A. Lector | 4 | 4 | 2 | 10 | 3 |
| B. Biblioteca | 2 | 6 | 5 | 13 | 0 |
| C. Primitives | 1 | 6 | 4 | 11 | 2 |
| D. Inputs | 0 | 4 | 3 | 7 | 1 |
| E. Overlays | 2 | 1 | 2 | 5 | 2 |
| F. Navegación y layout | 0 | 1 | 3 | 4 | 0 |
| G. Feedback y carga | 2 | 2 | 0 | 4 | 2 |
| **Componentes nuevos** | **11** | **24** | **19** | **54** | **10** |
| H. Sistema, tooling y docs | — | — | — | 16 huecos | 0 |
| I. Mejoras a componentes existentes | — | — | — | 31 huecos | 3 |

Pendientes: **44** componentes nuevos. Hito 1 cerrado salvo `C9` (tokens de icono).

Los identificadores (`A1`, `B3`, `H7`…) son estables: sirven de referencia en issues y commits.

---

## 0. Contrato que todo componente nuevo debe cumplir

Sacado de lo que el repo ya hace bien; cualquier añadido que lo rompa debería rechazarse en review.

1. **Controlado por defecto.** Estado propio solo para UI efímera (abierto/cerrado, foco, hover).
   Nada de `useState` interno para el valor (hoy lo incumplen `SearchField` y `UploadRow` en su demo).
2. **Solo tokens.** Cero `text-[…]`, `tracking-[…]`, `z-[…]`, `shadow-[…]` ni hex inline:
   `npm run check:tokens` debe pasar.
3. **Tema.** Colores vía variables CSS de `src/index.css`; `dark:` reservado a tints de
   superficies pequeñas. Covers y spines mantienen su color en ambos temas ("objetos").
4. **Tipografía ≥ 12px** y escala semántica (`text-eyebrow` … `text-display`, `text-hero`).
5. **Accesibilidad.** Focus visible, `aria-*` correctos, `Esc` en overlays, trap de foco con
   `useFocusTrap`, `prefers-reduced-motion` respetado (ya cubierto globalmente en `index.css`),
   icon-only con `label`/`aria-label`.
6. **`className` + spread.** `className` al contenedor raíz, `...rest` al elemento nativo,
   `ref` como prop (React 19).
7. **Portal** para todo overlay (`z-overlay` para modales, `z-popover` para anclados).
8. **Sin imágenes externas.** Covers generados desde la paleta.
9. **Registro completo** al añadir un componente: archivo en `components/`, specimen en
   `catalog/GenericSpecimens.tsx` o `catalog/Specimens.tsx`, entrada en `sections` de `App.tsx`,
   `Specimen` en `App.tsx`, fila en la tabla del `README.md`.
10. **`prefers-reduced-motion`**: nada depende de JS para animar; si hay animación nueva,
    declararla como keyframe en `tailwind.config.js` con token de duración.

---

## A. Lector (EPUB / PDF)

El sheet simula un lector completo, pero le falta **toda la capa de navegación y anotación**.
`ReaderToolbar` ya expone A−/A+, bookmark, descarga y página; ninguno de esos controles tiene
destino real, y `PreviewSheet` fija dos páginas en duro.

### A1 · `TableOfContents` — P0 · M · ✅

> **Implementado** en `src/components/TableOfContents.tsx` (specimen `toc`).

**Por qué**: es lo primero que ofrece un EPUB y no existe. `ReaderToolbar` no tiene entrada a
índice; `PreviewSheet` no tiene panel lateral de capítulos. Sin TOC, el "libro" es un carrusel de
páginas.

**API propuesta**

```tsx
type Chapter = { id: string; title: string; depth?: number; page: number; progress?: number }

<TableOfContents
  chapters={Chapter[]}
  currentId?: string
  onSelect={(id, page) => void}
  collapsible?: boolean   // árbol para EPUB, plano para PDF
/>
```

Reutilizar `Accordion`/`Collapsible` (C3) para anidar. Estados: capítulo activo
(`aria-current="location"`), capítulo ya leído (punto + `progress`), sin capítulos
(`EmptyState` compacto).

### A2 · `ReaderSettings` — P0 · M · ✅

> **Implementado** en `src/components/ReaderSettings.tsx` (specimen `reader-settings`), sobre
> `Popover` (C1) y `Slider` (D2). El specimen persiste con `usePersistentState`.

**Por qué**: `ReaderToolbar` pinta `A−` y `A+` pero no hay control de tipografía, interlineado,
tema de lectura ni márgenes. Es un popover con estado persistido, no un botón suelto.

**API propuesta**

```tsx
<ReaderSettings
  value={{ size: 100, lineHeight: 1.55, theme: 'paper', margins: 'normal' }}
  onChange={(next) => void}
  presets={['compact', 'normal', 'relaxed']}
/>
```

Depende de `Popover` (C1), `Slider` (D2), `SegmentedTabs` (existente) y `Switch` (existente).
Añadir `usePersistentState` (H13) para `library-reader-settings`.

### A3 · `AnnotationsPanel` + `AnnotationCard` — P0 · M · ✅

> **Implementado** en `src/components/AnnotationsPanel.tsx` (specimen `annotations`); el borrado
> pasa por `ConfirmDialog` (E1).

**Por qué**: `SidebarNav` ya muestra la entrada **Highlights** y el toolbar un bookmark, pero no
hay ningún componente que liste marcadores, subrayados o notas. El estado está prometido y nunca
se muestra: es el hueco más visible del sheet.

**API propuesta**

```tsx
type Annotation = {
  id: string
  kind: 'bookmark' | 'highlight' | 'note'
  page: number
  excerpt?: string
  note?: string
  color?: 'moss' | 'sage' | 'sand' | 'opal'
  createdAt: string
}

<AnnotationsPanel annotations={Annotation[]} filter="all" onFilter={...} onJump={...} onDelete={...} />
<AnnotationCard annotation={...} onJump onDelete />
```

`AnnotationCard`: pestaña de color a la izquierda (nunca solo color: siempre icono + etiqueta),
extracto a 3 líneas, meta (página · fecha), acciones `Ir`, `Editar`, `Eliminar` con `ConfirmDialog`
(E1). Filtro con `FilterChips` existente. Vacío con `EmptyState` (G4).

### A4 · `HighlightPopover` + `HighlightSwatches` — P1 · M

**Por qué**: anotar es el core de un lector. Falta la burbuja sobre selección de texto con colores
y acciones (subrayar / nota / copiar). `HighlightSwatches` debe validar contraste de tinta sobre
cada color de la paleta (los 5 colores del brief), no inventar tonos.

Depende de `Popover` (C1). Posicionamiento: **no** reutilizar `Tooltip` (no es interactivo ni hace
flip).

### A5 · `SearchInBook` + `SearchResultRow` — P1 · M

**Por qué**: `SearchField` es genérico y sin resultados. La búsqueda dentro del libro necesita
contador, resaltado del término y navegación entre coincidencias.

```tsx
<SearchInBook query onChange onNext onPrev total current results={...} />
```

### A6 · `ReaderViewMode` (página simple / doble + zoom PDF) — P1 · S

**Por qué**: `PreviewSheet` hardcodea dos `BookPage` (`page` y `page + 1`) y no hay zoom. Un PDF
necesita zoom y modo scroll; un EPUB en móvil necesita una sola página.

```tsx
<ReaderViewMode value="single" | "dual" | "scroll" zoom={1} onZoomChange onChange />
```

Añadir al `ReaderToolbar` existente, no crear otro toolbar.

### A7 · `NoteComposer` — P2 · S

Editor inline para la nota de un highlight: `Textarea` (existente) + `Button` guardar/cancelar +
`Kbd` con el atajo. Sin editor rico.

### A8 · `PageJumpInput` — P2 · S

Campo numérico para saltar a página. Puede resolverse con `NumberInput` (D3); se lista como
componente solo si se quiere el contador `de N` integrado en el `ReaderToolbar`.

---

## B. Biblioteca (organización)

Hoy solo hay `Shelf` (fila horizontal) y `SpineShelf` (lomos). No hay vista principal de
biblioteca, ni orden, ni metadatos, ni etiquetas, ni acciones sobre un libro.

### B1 · `BookGrid` + `BookTile` — P0 · M

**Por qué**: la pantalla por defecto de una biblioteca es una rejilla de portadas. `Shelf` no
sirve (fila única, alturas hardcodeadas) y `SpineShelf` es una vista "estantería" de exhibición.
`BookCover` es la portada, no la celda: falta el tile con título, autor, progreso y menú de
acciones.

```tsx
<BookGrid books={LibraryBook[]} columns={2|3|4|5} progress onOpen onAction />
<BookTile book progress interactive onOpen actions={<BookActionsMenu .../>} />
```

Responsive real (2→5 columnas), `EmptyState` integrado, `Skeleton variant="cover"` para carga.

### B2 · `ViewToggle` — P1 · S

Alterna `grid | list | spines`. Puede implementarse sobre `SegmentedTabs` (existente) con iconos;
se lista aparte porque necesita `aria-label` y estado persistido.

### B3 · `SortControl` — P1 · S

`SegmentedTabs` no es un control de orden. Falta orden por título / autor / añadido / progreso /
reciente, ascendente o descendente. `Select` nativo es aceptable como base; falta la composición.

### B4 · `BookDetail` (ficha) — P1 · M

**Por qué**: `LibraryBook` ya trae `year`, `format`, `status`, `pages`, `progress`, pero no hay
ningún componente que los muestre como ficha. `PreviewSheet` solo pinta `{year} · {pages}p` en una
línea. Falta la description-list con sinopsis, editorial, ISBN, idioma, series.

### B5 · `BookListRow` — P1 · M

Vista de lista (portada 32px + título + autor + formato + progreso + acciones). Es la pareja de
`BookGrid` en el `ViewToggle`.

### B6 · `Tag` — P1 · S

Etiqueta de lectura con `removable`. `Badge` no sirve como tag editable (no tiene `onRemove` ni
`aria-label` de borrado). Diferencia con `Badge`: `Tag` es dato del usuario, `Badge` es estado.

### B7 · `TagInput` — P1 · M

Crear/quitar etiquetas con `Enter`, `Backspace`, sugerencias y límite. Necesario para organizar
la biblioteca, hoy inexistente (`FilterChips` filtra, no etiqueta).

### B8 · `CollectionPicker` — P2 · S

Asignar un libro a una colección/estantería. Depende de `Combobox` (D1) o de `DropdownMenu` con
búsqueda.

### B9 · `BookActionsMenu` — P2 · S

Composición, no primitivo: `DropdownMenu` (existente) + `ConfirmDialog` (E1) con
Abrir / Descargar / Mover a colección / Marcar como leído / Eliminar. Hoy `Trash2` existe como
icono suelto sin componente que lo use.

### B10 · `ReadingStats` — P2 · M

Resumen de lectura (libros terminados, páginas, racha, tiempo). Se construye con `Card`
(existente) + `ProgressRing` (existente); se lista porque el sheet no tiene ninguna vista de
agregados.

### B11 · `ShelfScroller` — P2 · S

`Shelf` usa `overflow-x-auto` con `.no-scrollbar`: no hay flechas, ni indicador de que hay más, ni
navegación por teclado entre portadas. Envoltorio con botones anterior/siguiente y `scroll-snap`.

### B12 · `ShelfOverflowIndicator` — nota de diseño (absorbida en B11, no cuenta)

El indicador de recorte lateral **no** debe ser un gradiente: las reglas visuales del README los
prohíben. Usar una máscara plana con `--canvas` o un borde. Se implementa dentro de B11, así que
no suma componente nuevo; si se descarta, el recorte se comunica con las flechas.

### B13 · `EmptyState` por dominio — P2 · S

Existe `EmptyState` con copy fijo ("Your shelf is empty"). Faltan variantes: sin resultados de
búsqueda, sin anotaciones, error de carga, sin conexión. Ver I-mejoras.

---

## C. Primitives genéricos

La sección 06 (`Primitives`) es el kit base; le faltan los cimientos que hoy se improvisan.

### C1 · `Popover` — P0 · M · ✅

> **Implementado** en `src/components/Popover.tsx` (specimen `popover`).

**Por qué**: el hueco estructural más importante. `DropdownMenu` solo hace menús con
`role="menu"`; no hay contenedor anclado arbitrario. Lo necesitan `ReaderSettings` (A2),
`HighlightPopover` (A4), el panel de filtros, el selector de colección y cualquier "más opciones"
no-menu. Sin `Popover`, cada uno de esos componentes reinventará posicionamiento y foco.

```tsx
<Popover trigger={ReactNode} placement="bottom-start" open onOpenChange modal={false}>
  {(close) => ReactNode}
</Popover>
```

Requisitos: flip/shift básico, cierre por `Esc` y click-outside, foco devuelto al trigger, portal
con `z-popover`, sin dependencia externa (no `@floating-ui` salvo que se acepte una dep).

### C2 · `Tabs` — P1 · M

**Por qué**: `SegmentedTabs` es un control segmentado, no tabs de contenido. Faltan tabs
subrayadas para paneles (TOC / Anotaciones / Búsqueda), con `aria-controls`, `role="tabpanel"`,
`tabindex` móvil y navegación con flechas. `SegmentedTabs` hoy declara `role="tablist"` pero no
tiene paneles ni roving tabindex: es un uso incorrecto de ARIA que conviene corregir (ver I-mejoras).

### C3 · `Accordion` / `Collapsible` — P1 · M · ✅

> **Implementado** en `src/components/Accordion.tsx` (specimen `accordion`).

Capítulos anidados del TOC, secciones de ajustes, FAQ. `Collapsible` (sin grupo) + `Accordion`
(grupo con `single`/`multiple`), `aria-expanded`, `aria-controls`, animación con
`grid-template-rows` (sin medir alturas en JS).

### C4 · `Avatar` — P1 · S

Solo existe `AvatarButton` (siempre interactivo, con `button`). Falta el avatar presentacional
para filas de lista, autores y comentarios.

### C5 · `AvatarGroup` — P2 · S

Pila de avatares con "+N". Bajo valor para una biblioteca; incluir solo si aparecen clubes/compartir.

### C6 · `Table` — P1 · L

**Por qué**: no hay ninguna tabla y hay casos claros: historial de subidas, vista lista, gestión
de etiquetas. `Card` no sustituye una tabla. Debe ser accesible (`<table>`, `scope`, caption),
ordenable y con `sticky` header.

```tsx
<Table columns={Column[]} rows={T[]} sort={{ key, dir }} onSort />
```

### C7 · `StatusDot` — P2 · S

Indicador de estado (leyendo, terminado, error) sin texto, usado en tiles y spines. Hoy
`Badge dot` lo cubre parcialmente.

### C8 · `ScrollArea` + sombras de recorte — P2 · M

`no-scrollbar` oculta el scroll por completo (mala affordance). Hace falta un contenedor con
scrollbar fina tokenizada y bordes de "hay más" planos (sin gradiente, según las reglas visuales).

### C9 · `Icon` (wrapper de `lucide-react`) — P1 · S

**Por qué**: hoy los iconos se declaran a mano con tamaños y grosores arbitrarios y **no están
guardados por `check:tokens`**. Distribución real en el repo:

| `size` | 10 | 11 | 12 | 14 | 15 | 18 | 20 | 40 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| usos | 1 | 2 | 7 | 20 | 12 | 1 | 1 | 1 |

| `strokeWidth` | 1.5 | 1.7 | 1.8 | 2 | 2.4 | 3 |
| --- | --- | --- | --- | --- | --- | --- |
| usos | 1 | 3 | 2 | 1 | 1 | 1 |

Propuesta: tokens `icon-sm|md|lg` (12/14/15 → 3 pasos) + `icon-stroke` (1.7), y que
`check-tokens.mjs` falle ante `size={n}`/`strokeWidth={n}` en `.tsx`.

### C10 · `Stack` / `Cluster` — P2 · S

Layout helpers que hoy se repiten como `flex items-center gap-2` decenas de veces. Opcional: si no
se quiere un sistema de layout, documentar la convención y omitirlo.

### C11 · `Divider` — ya existe. Sin cambios.

---

## D. Inputs

### D1 · `Combobox` / `Autocomplete` — P1 · L

**Por qué**: `Select` es un `<select>` nativo (correcto para listas cortas), pero filtrar por autor
o buscar una colección entre muchas exige escribir. No hay nada intermedio.

```tsx
<Combobox options={Option[]} value onChange onQuery filter="startsWith" | "includes" multiple />
```

Accesibilidad completa: `role="combobox"`, `aria-expanded`, `aria-activedescendant`, flechas,
`Home`/`End`, `Enter`, `Esc`.

### D2 · `Slider` + `RangeSlider` — P1 · M · ✅

> **Implementado** en `src/components/Slider.tsx` (specimen `slider`).

**Por qué**: necesario para tamaño de letra, interlineado, zoom de PDF y scrubber de progreso. Hoy
`A−`/`A+` son botones sin destino. `RangeSlider` (dos pulgares) cubre el filtro por año de
publicación (1960–1980), un caso natural de una biblioteca.

`<input type="range">` estilizado con tokens, `aria-valuetext` cuando el valor no es numérico
("Grande", "1.6×"), y en el rango `aria-valuetext` con el par ("1960 a 1980"). Implementar ambos
sobre una misma base para no duplicar el estilo del thumb.

### D3 · `NumberInput` / `Stepper` — P2 · S

Salto de página, número de columnas, año. Con `−`/`+`, límites y `inputMode="numeric"`.

### D4 · `FormField` — P1 · M

**Por qué**: label + hint + error está duplicado en `TextField`, `Textarea`, `Select` y en los
grupos. Y está **incompleto de forma inconsistente**:

| Componente | `label` | `hint` | `error` |
| --- | --- | --- | --- |
| `TextField` | sí | sí | sí (ring danger + mensaje) |
| `Textarea` | sí | sí | **no** |
| `Select` | sí | **no** | **no** |
| `Checkbox` | sí | sí | **no** |
| `RadioGroup` | sí | — | **no** |
| `Switch` | sí | sí | **no** |

`FormField` debe centralizar `id`, `aria-describedby`, `aria-invalid`, el mensaje y el icono de
error, y los inputs pasar a componerlo.

### D5 · `FormSection` + `FormErrorSummary` — P2 · S

Agrupación con leyenda y resumen de errores al principio del formulario con enlaces a cada campo
(patrón a11y para formularios largos: subida múltiple, ajustes).

### D6 · `Checkbox` indeterminado — mejora, P2 · S

`indeterminate` para "seleccionar todos" en la tabla de subidas. Es una prop de `Checkbox`, **no
suma componente nuevo**; se lista aquí por trazabilidad y aparece también en la tabla I.

### D7 · `Select` con grupos y placeholder — mejora, P2 · S

`<optgroup>`, opción vacía y `size`/multi. Prop de `Select`, **no suma componente nuevo**; ver
tabla I.

---

## E. Overlays

Hoy hay `Dialog` (sm/md), `PreviewModal`, `DropdownMenu` y `Tooltip`. Faltan las capas intermedias.

### E1 · `ConfirmDialog` — P0 · S · ✅

> **Implementado** en `src/components/ConfirmDialog.tsx` (specimen `confirm`).

**Por qué**: hay acciones destructivas (`Trash2`, `danger` en menús) y ningún patrón de
confirmación. Debe ser una composición de `Dialog` con tono `danger`, texto de consecuencia,
botón de confirmar nombrado por la acción ("Eliminar libro", no "OK") y foco inicial en Cancelar.

```tsx
<ConfirmDialog open title description confirmLabel="Delete book" tone="danger" onConfirm onClose />
```

### E2 · `Drawer` (nav móvil) — P0 · M · ✅

> **Implementado** en `src/components/Drawer.tsx` (specimen `drawer`).

**Por qué**: `SidebarNav` y el `Index` del sheet solo existen en desktop (`lg:block`). En móvil no
hay navegación: solo una fila de chips que salta secciones. Hace falta un drawer con
`SidebarNav` dentro, trap de foco, `Esc` y bloqueo de scroll (ya resuelto en `useFocusTrap`).

### E3 · `Sheet` (bottom sheet genérica) — P1 · M

`PreviewSheet` es una hoja de dominio. Falta la hoja genérica móvil (filtros, ajustes,
anotaciones) con drag handle, snap y `role="dialog"`. En desktop debe degradar a `Popover` o
`Dialog`.

### E4 · `ContextMenu` — P2 · M

Click derecho / long-press sobre un libro. Bajo coste si `DropdownMenu` se factoriza a un primitivo
de menú posicionado (ver C1).

### E5 · `CommandPalette` — P2 · M

La hoja ya tiene `Kbd` como specimen, así que la promesa de atajos existe sin paleta detrás:
`⌘K` / `Ctrl K` para buscar libros, capítulos y acciones. Depende de `Dialog` + `Combobox`.

---

## F. Navegación y layout

### F1 · `Pagination` — P1 · M

Biblioteca, resultados de búsqueda e historial de subidas. Página anterior/siguiente, números con
elipsis, `aria-current="page"`, y variante compacta para móvil.

### F2 · `Breadcrumbs` — P2 · S

`Biblioteca / Autor / Libro`, con `aria-label="Breadcrumb"` y `aria-current="page"` en el último.

### F3 · `PageHeader` — P2 · S

Título + eyebrow + acciones + breadcrumb opcional. El `Section` de `catalog/Specimen.tsx` es del
sheet, no reutilizable como cabecera de producto.

### F4 · `AppShell` — P2 · M

Layout con header sticky + nav + contenido + footer. Hoy `App.tsx` mezcla el chrome del sheet con
el layout de producto; un `AppShell` separaría ambos y daría el marco responsive que falta
(header móvil con menú, `Drawer` E2).

---

## G. Feedback y carga

### G1 · `ToastProvider` + `useToast` + `ToastStack` — P0 · M · ✅

> **Implementado** en `src/components/ToastProvider.tsx` (specimen `toasts`).

**Por qué**: `Toast` es puramente presentacional: sin temporizador, sin tonos, sin apilado, sin
portal y sin contexto. Cualquier acción real (Añadido a la estantería, Subida completada, Error al
importar) necesita un `toast()` imperativo que hoy no existe.

Requisitos: cola con máximo 3, auto-dismiss pausable en hover/focus, `role="status"` /
`aria-live="polite"`, acción "Deshacer" con timeout, portal con `z-overlay` y respeto de
`prefers-reduced-motion`.

### G2 · `Spinner` — P0 · S · ✅

> **Implementado** en `src/components/Spinner.tsx` (specimen `spinner`).

No hay indicador de carga indeterminada. `Skeleton` cubre carga con forma conocida; importar y
parsear un EPUB no la tiene. `size` (sm/md), `label` obligatoria para lectores de pantalla y
animación basada en `spinning` animation token (hoy no existe en `tailwind.config.js`).

### G3 · `ErrorBoundary` — P1 · S

Ningún componente está envuelto. Un error de render deja la página en blanco. Falta el boundary
con `componentDidCatch` y un `ErrorState` de fallback.

### G4 · `ErrorState` — P1 · S

Variante de `EmptyState` para error: icono `CircleAlert`, mensaje, botón `Reintentar`. Hoy
`EmptyState` solo sabe decir "Your shelf is empty".

---

## H. Sistema, tooling y documentación

Estos huecos no son componentes visuales, pero limitan la calidad del kit tanto como los anteriores.

| ID | Hueco | Impacto | Esfuerzo |
| --- | --- | --- | --- |
| H1 | **Sin barrel** `src/components/index.ts` | imports largos y tabla de props manual en el README | S |
| H2 | **`Portal`/`usePortal` duplicado** (`createPortal` en `Dialog` y `PreviewModal`) | overlays que no comparten gestión de foco/scroll/z-index | S |
| H3 | **Sin `Overlay` manager** (apilado, scroll lock compartido, `Esc` priorizado) | dos overlays abiertos pelean por el foco y el `overflow` del body | M |
| H4 | **`Tooltip` sin portal ni flip ni delay** | se recorta dentro de contenedores con `overflow-hidden` (`Shelf`, `SpineShelf`) | M |
| H5 | **Sin hooks compartidos**: `useClickOutside`, `useControllableState`, `useMediaQuery`, `useHotkeys`, `usePersistentState` | lógica repetida o inexistente (`DropdownMenu` implementa click-outside a mano) | M |
| H6 | **`check:tokens` no cubre iconos, spacing, radios ni breakpoints** | tamaños de icono y grosores ya divergen (C9) | S |
| H7 | **Sin ESLint** (`eslint-plugin-jsx-a11y`, `typescript-eslint`, `react-hooks`) | a11y y hooks sin red de seguridad en CI | M |
| H8 | **Sin Prettier** ni formato de import order | diffs ruidosos | S |
| H9 | **Sin tests** (vitest + Testing Library + `vitest-axe`) | los 37 componentes no tienen ni un test de contrato ni de accesibilidad | L |
| H10 | **Sin CI** (no existe `.github/`) | `build` + `check:tokens` dependen de ejecución manual | S |
| H11 | **Sin tabla de props por specimen** | el catálogo muestra demos, no APIs; el README se mantiene a mano y ya puede divergir | M |
| H12 | **Sin copia de código por specimen** | no se puede llevar un snippet al proyecto consumidor | M |
| H13 | **Sin capa de persistencia** | `theme.tsx` implementa `localStorage` + `matchMedia` a mano; lo mismo harán settings y vista | S |
| H14 | **Sin virtualización** | `SpineShelf` y `BookGrid` renderizan todo; con cientos de libros se degrada | M |
| H15 | **Copy hardcodeado en inglés** dentro de los componentes (`"Your shelf is empty"`, `"Full shelf"`, `"Undo"`) | no hay i18n ni un `lib/copy.ts`; el español exigirá tocar cada componente | M |
| H16 | **Sin `CHANGELOG.md` ni licencia** | un kit con versiones (`0.1.0`) no comunica cambios | S |

---

## I. Mejoras a componentes existentes

No son componentes nuevos: son huecos dentro de lo que ya hay. Ya resueltos: `Toast` (tonos,
icono, acción etiquetable, dismiss), `EmptyState` (`icon`/`title`/`description`/`action`,
`compact`) y foco inicial de `Dialog` vía `[data-autofocus]`.

| Componente | Hueco |
| --- | --- |
| `SearchField` | Estado interno: no acepta `value`/`onChange`; sin `onSubmit`, sin `loading`, sin `type="search"`, sin slot de atajo (`Kbd`) |
| `FilterChips` | Solo selección única; sin multi-select, sin contadores, sin variante descartable |
| `SegmentedTabs` | Declara `role="tablist"`/`role="tab"` sin `aria-controls` ni `tabpanel`, y sin roving tabindex (flechas) |
| `Tooltip` | Solo hover/focus-within; no alcanzable si el hijo no es focusable; sin delay; sin flip; sin portal |
| `Toast` | Sin variantes de tono, sin temporizador, sin icono por tono, sin acción etiquetable, sin portal ni apilado |
| `EmptyState` | Copy fijo, sin props de icono/título/acción, una sola variante (sin resultados / error / offline) |
| `Alert` | Sin variante `title`-only ni `size`; sin animación de salida en `onDismiss` |
| `Card` | Sin `as` polimórfico, sin variante interactiva (hover/lift) ni slot de media |
| `Select` | Sin `error`, sin `hint`, sin placeholder, sin `optgroup` |
| `Textarea` | Sin `error`, sin auto-resize |
| `Checkbox` | Sin `indeterminate`, sin `error` |
| `RadioGroup` | Sin `error`, sin variante horizontal |
| `Badge` | Sin `removable`, sin contador truncado (`99+`) |
| `ProgressBar` | Sin `indeterminate`, sin `size`, sin `tone`, sin `aria-label` |
| `ProgressRing` | Sin `label` accesible (hoy el número es texto suelto), sin `tone` de track |
| `BookCover` / `CoverArt` | Sin soporte de imagen real (documentado), sin estado de carga/error de portada, sin slot de badge |
| `Shelf` | Sin flechas ni indicador de overflow, sin estado vacío, `action` booleano con copy fijo ("Full shelf") |
| `SpineShelf` | Sin navegación por flechas entre lomos, sin virtualización, sin indicador de recorte |
| `Dropzone` | Sin `disabled`, sin validación de tamaño, sin estado de error, sin `aria-describedby` con los formatos aceptados |
| `UploadRow` | Sin reintento; solo `onCancel` |
| `Dialog` | Sin `size="lg"` ni modo fullscreen; sin `initialFocus` configurable |
| `DropdownMenu` | `align` solo `start|end`; sin submenús; sin `onOpenChange` controlado |
| `AvatarButton` | Sin menú asociado (el dropdown de cuenta falta) |
| `AvatarButton` + `Wordmark` | Sin `aria-label` de marca en el wordmark (¿enlace a home?) |
| `Kbd` | Sin atajo compuesto (`⌘` + `K`) ni variante de teclas unidas |
| `Skeleton` | Sin `count`/`lines` compuesto ni `aria-busy` en el contenedor |
| `Divider` | Sin variante de espaciado ("spaced") |
| `SidebarNav` | Sin estado colapsado y sin badge de conteo por ítem (Uploads, Highlights) |
| `ReaderToolbar` | A−/A+ y descarga sin destino; sin TOC, sin ajustes, sin búsqueda |
| `PreviewSheet` | Dos páginas fijas; sin single-page, sin zoom, sin TOC |
| `theme.tsx` | Sin estado `system` explícito de tres vías (claro / oscuro / sistema) |

---

## J. Tokens y escala que faltan

Añadir en `tailwind.config.js` (y, si aplica, guardarlos en `check-tokens.mjs`):

| Token | Para qué | Valores propuestos |
| --- | --- | --- |
| `icon-sm/md/lg` | tamaño de icono (hoy 10–40 px a mano) | 12 / 14 / 15 px |
| `icon-stroke` | grosor de trazo (hoy 1.5–3) | 1.7 |
| `animation-spin` / `duration-spin` | `Spinner` | 900 ms linear |
| `shadow-popover` | menús y popovers anclados | ya se usa `shadow-lift`; unificar |
| `max-w-drawer` | `Drawer` / `Sheet` | 320 px |
| `size-cover-xs/sm/md` | portada en tile, fila, ficha | 40 / 56 / 96 px |
| `space-*` semántico | si se adopta `Stack` (C10) | — |
| `z-toast` | toasts por encima de modales | 60 |
| `enter/exit` keyframes | `Dialog`, `Drawer`, `Sheet` | `fade` + `rise` ya existen; falta `slide` |

---

## K. Lo que **no** hace falta (y por qué)

Para que la lista anterior no se lea como "añadir todo":

- **`DatePicker` / `Calendar`** — no hay caso de uso; el año del libro es un `TextField`.
- **`PasswordField` / `AuthForm`** — no hay autenticación en el alcance.
- **`RichTextEditor`** — las notas son texto plano; `Textarea` basta.
- **`Charts`** — `ReadingStats` se resuelve con `ProgressRing`/`ProgressBar`.
- **`FileUpload` con chunking / reanudación** — la subida es simulada por diseño.
- **`Carousel` genérico** — solo se necesita el de estantería (B11).
- **`Video` / `Audio` player**, **`Map`**, **`Kanban`**, **`TreeView` genérico** — fuera de dominio.
  (`TableOfContents` es un árbol, pero específico y pequeño; C3 lo cubre.)

---

## L. Roadmap sugerido

### Hito 1 — Cerrar el lector (P0 de A + C1 + E1 + G1/G2) — ✅ 10/11

1. `Popover` (C1) — desbloquea A2, A4 y el panel de filtros.
2. `ReaderSettings` (A2) + `Slider` (D2) + tokens de icono (C9).
3. `TableOfContents` (A1) + `Accordion` (C3).
4. `AnnotationsPanel` (A3) + `ConfirmDialog` (E1).
5. `ToastProvider` (G1) + `Spinner` (G2).
6. `Drawer` (E2) para que el `SidebarNav` exista en móvil.

**Resultado**: el lector tiene índice, ajustes, anotaciones, confirmación y feedback. El sheet deja
de prometer estados que no muestra. Implementados los pasos 1–6; queda `C9` (tokens de icono)
como pieza del paso 2.

### Hito 2 — Hacer usable la biblioteca (P0/P1 de B + F1 + tabla)

7. `BookGrid` + `BookTile` (B1), `BookListRow` (B5), `ViewToggle` (B2), `SortControl` (B3).
8. `BookDetail` (B4), `Tag` (B6), `TagInput` (B7).
9. `Tabs` (C2), `Table` (C6), `Pagination` (F1), `FormField` (D4).

**Resultado**: la biblioteca se puede ver, ordenar, filtrar, etiquetar y abrir con ficha.

### Hito 3 — Robustez del kit (H + P2)

10. `ErrorBoundary` (G3) + `ErrorState` (G4).
11. `Combobox` (D1), `Sheet` (E3), `CommandPalette` (E5).
12. Barrel (H1), `Portal`/hooks compartidos (H2, H5), ESLint + Prettier (H7, H8).
13. Tests de accesibilidad con `vitest-axe` (H9), CI (H10).
14. Tabla de props por specimen (H11) y snippet copiable (H12).
15. Virtualización (H14) y `lib/copy.ts` (H15).

---

## M. Definición de "terminado" para un componente nuevo

- [ ] Controlado, con `className` y `...rest` en el elemento correcto.
- [ ] `npm run build` pasa (incluye `check:tokens` y `tsc --noEmit`).
- [ ] Funciona en claro y oscuro sin `dark:` ad-hoc más allá de tints.
- [ ] Teclado: `Tab` llega, `Enter`/`Space` activan, `Esc` cierra si es overlay, foco visible.
- [ ] `aria-*` correctos; si es overlay, trap de foco con `useFocusTrap`.
- [ ] Sin texto por debajo de 12 px; tamaños de icono desde token.
- [ ] Estados demo: default, hover, focus, disabled, loading, error, vacío (los que apliquen).
- [ ] Specimen en el catálogo, entrada en `sections` de `App.tsx` y fila en `README.md`.
- [ ] Copy extraído a una constante (preparado para i18n).
