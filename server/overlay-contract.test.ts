import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

/**
 * Static contract guards for the two component-sheet findings the audit fixed:
 * `DropdownMenu` is an overlay and has to obey the sheet's overlay invariant
 * (portal + `useFocusTrap`, AGENTS.md § Hard invariants, CONVENTIONS.md rule 7),
 * and the component table must not resurrect the offline write queue that
 * ADR-0064/ADR-0095 retired. Both read the real tree, so the promise cannot
 * drift back behind a green build.
 */

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const read = (path: string) => readFileSync(`${ROOT}${path}`, 'utf8')

test('DropdownMenu portals its menu and traps focus', () => {
  const dropdown = read('src/components/DropdownMenu.tsx')
  const sections = read('src/catalog/sections.ts')

  assert.match(
    dropdown,
    /import\s*\{[^}]*\bcreatePortal\b[^}]*\}\s*from\s*'react-dom'/,
    'DropdownMenu must import createPortal from react-dom',
  )
  const portalIndex = dropdown.indexOf('createPortal(')
  assert.notEqual(portalIndex, -1, 'DropdownMenu must render its menu through createPortal')
  assert.match(
    dropdown.slice(portalIndex),
    /\bdocument\.body\b/,
    'the portalled menu must mount on document.body, not inside the trigger card',
  )
  assert.match(
    dropdown,
    /import\s*\{[^}]*\buseFocusTrap\b[^}]*\}\s*from\s*'\.\.\/lib\/useFocusTrap'/,
    'DropdownMenu must use the shared useFocusTrap',
  )
  assert.match(
    dropdown,
    /useFocusTrap\(\s*menuRef\s*,\s*open\s*,/,
    'useFocusTrap must guard the open menu, not a placeholder',
  )

  const overlaysStart = sections.indexOf("id: 'overlays'")
  const accessStart = sections.indexOf("id: 'access'")
  assert.ok(
    overlaysStart !== -1 && accessStart > overlaysStart,
    'src/catalog/sections.ts has no overlays section before access',
  )
  const overlays = sections.slice(overlaysStart, accessStart)
  assert.match(
    overlays,
    /\['dropdown',\s*'DropdownMenu'\]/,
    'DropdownMenu is still registered in the Overlays section',
  )
})

test('the component table does not promise the retired offline queue', () => {
  const readme = read('README.md')
  const row = readme
    .split('\n')
    .find((line) => line.startsWith('| `AnnotationCard` |'))
  assert.ok(row, 'README.md has no `AnnotationCard` row in the component table')
  assert.doesNotMatch(row, /queue/i, `the AnnotationCard row still mentions a queue: ${row}`)

  const panel = read('src/components/AnnotationsPanel.tsx')
  assert.doesNotMatch(panel, /queue/i, 'AnnotationsPanel still promises an offline write queue')
  assert.doesNotMatch(
    panel,
    /Not synced/,
    'AnnotationsPanel still renders the *Not synced* card ADR-0064 retired',
  )
})
