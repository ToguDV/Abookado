import { expect, test, type Page } from '@playwright/test'
import { sections, totalComponents } from '../src/catalog/sections.ts'

/**
 * The sheet's smoke test: the visual contract, checked by a browser.
 *
 * `app.spec.ts` proves the application works; this proves the parts it is
 * assembled from still render. The registry in `src/catalog/sections.ts` is
 * imported here, so the index, the render tree and this check cannot drift
 * apart — a specimen registered and never rendered fails the run instead of
 * disappearing quietly (ADR-0035).
 *
 * What it deliberately does not do is compare pixels. Golden images come after
 * the suite is stable, not instead of assertions that mean something.
 */

/** One specimen's card, addressed by the id the registry gives it. */
function specimen(page: Page, id: string) {
  return page.locator(`section[id="${id}"]`)
}

test('every section in the registry renders its specimens', async ({ page }) => {
  await page.goto('/components')

  /* the sheet itself, before any specimen: it is not the app's entry point */
  await expect(page.getByRole('heading', { level: 1, name: 'Abookado' })).toBeVisible()
  await expect(page.getByRole('banner')).toContainText(`${totalComponents} components`)

  for (const section of sections) {
    const region = page.locator(`section[id="${section.id}"]`)
    await expect(region, `the ${section.title} section is missing`).toHaveCount(1)
    await expect(region.getByRole('heading', { level: 2, name: section.title })).toBeVisible()

    /* the count in the header is the registry's, not a hand-written number */
    const claimed = await region
      .locator('header')
      .first()
      .evaluate((header) => header.lastElementChild?.textContent?.trim() ?? '')
    expect(claimed, `the ${section.title} header claims the wrong count`).toBe(
      String(section.items.length),
    )

    for (const [id, name] of section.items) {
      const card = specimen(page, id)
      await expect(card, `${name} is registered but not rendered`).toHaveCount(1)
      await expect(region.locator(`section[id="${id}"]`)).toHaveCount(1)
      /* the specimen's own title, not an `h3` a demo happens to draw */
      await expect(card.locator('header').first().locator('h3')).toHaveText(name)

      /* the stage is where the demo lives: an empty one is a component that
         stopped rendering, which is the whole point of the check */
      const stage = await card.evaluate((element) => {
        const box = element.querySelector(':scope > div > div')
        if (!box) return null
        const rect = box.getBoundingClientRect()
        return {
          painted: box.childElementCount > 0 || (box.textContent ?? '').trim().length > 0,
          width: rect.width,
          height: rect.height,
        }
      })
      expect(stage, `${name} has no stage`).not.toBeNull()
      expect(stage!.painted, `${name} renders an empty stage`).toBe(true)
      expect(stage!.width, `${name} has no width`).toBeGreaterThan(0)
      expect(stage!.height, `${name} has no height`).toBeGreaterThan(0)
    }
  }

  /* exactly the registry, in both directions: an unregistered specimen on the
     page is as wrong as a registered one that is missing */
  const rendered = await page.evaluate(() =>
    [...document.querySelectorAll('section')]
      .filter((element) => element.querySelector(':scope > div > header > h3'))
      .map((element) => element.id),
  )
  expect(rendered.sort()).toEqual(sections.flatMap((section) => section.items.map(([id]) => id)).sort())

  /* the index is the same list, so every anchor resolves to the section it names */
  const index = page.getByRole('navigation', { name: 'Components' })
  const links = await index.locator('a').evaluateAll((anchors) =>
    anchors.map((anchor) => anchor.getAttribute('href')),
  )
  expect(links).toEqual(
    sections.flatMap((section) => [
      `#${section.id}`,
      ...section.items.map(([id]) => `#${id}`),
    ]),
  )
})

/**
 * One overlay, walked the way a keyboard user walks it: the panel takes the
 * focus, Tab cannot leave it, Escape closes it and focus goes back to the
 * control that opened it. `Dialog` is the specimen for this because it is the
 * one every other overlay is built like.
 */
test('an overlay traps the keyboard, closes on Escape and returns the focus', async ({ page }) => {
  await page.goto('/components')

  /* `Remove book` is on two specimens: the id is what tells them apart */
  const opener = specimen(page, 'dialog').getByRole('button', { name: 'Remove book' })
  await opener.click()

  const dialog = page.getByRole('dialog', { name: 'Remove from library?' })
  await expect(dialog).toBeVisible()

  /* the trap lands on the first control and the page behind it does not scroll */
  await expect(dialog.getByRole('button', { name: 'Close dialog' })).toBeFocused()
  await expect(page.locator('body')).toHaveCSS('overflow', 'hidden')

  /* Shift+Tab off the first control wraps to the last, and Tab off the last
     comes back: the panel holds the focus instead of handing it to the page */
  await page.keyboard.press('Shift+Tab')
  await expect(dialog.getByRole('button', { name: 'Remove', exact: true })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(dialog.getByRole('button', { name: 'Close dialog' })).toBeFocused()

  for (let step = 1; step <= 6; step += 1) {
    await page.keyboard.press('Tab')
    const inside = await page.evaluate(
      () =>
        document.querySelector('[role="dialog"]')?.contains(document.activeElement) ?? false,
    )
    expect(inside, `Tab ${step} left the dialog`).toBe(true)
  }

  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('body')).toHaveCSS('overflow', 'visible')
  await expect(opener).toBeFocused()
})

/**
 * `DropdownMenu` is an overlay too: its menu has to leave the specimen's
 * `overflow-hidden` card for `document.body`, take the focus, keep Tab inside
 * itself, close on Escape and hand the focus back to the trigger.
 */
test('the dropdown menu portals into the body and keeps the keyboard inside', async ({ page }) => {
  await page.goto('/components')

  const opener = specimen(page, 'dropdown').getByRole('button', { name: 'Book actions' })
  await opener.click()

  const menu = page.getByRole('menu', { name: 'Book actions' })
  await expect(menu).toBeVisible()

  /* a portal child of the body, not a descendant of the specimen card */
  const parent = await menu.evaluate((element) => element.parentElement?.tagName ?? null)
  expect(parent, 'the menu is not a direct child of document.body').toBe('BODY')

  /* fixed coordinates measured from the trigger: the menu sits in the viewport
     and its last item is hit-testable, so no ancestor clipped it */
  const geometry = await menu.evaluate((element) => {
    const box = element.getBoundingClientRect()
    const item = element.querySelectorAll('[role="menuitem"]')[2]
    const itemBox = item?.getBoundingClientRect()
    const hit =
      itemBox &&
      document.elementFromPoint(
        itemBox.left + itemBox.width / 2,
        itemBox.top + itemBox.height / 2,
      )
    return {
      position: getComputedStyle(element).position,
      top: box.top,
      bottom: box.bottom,
      viewport: window.innerHeight,
      lastItemHit: Boolean(item && hit && element.contains(hit)),
    }
  })
  expect(geometry.position).toBe('fixed')
  expect(geometry.top).toBeGreaterThanOrEqual(0)
  expect(geometry.bottom).toBeLessThanOrEqual(geometry.viewport)
  expect(geometry.lastItemHit, 'the last menu item is clipped').toBe(true)

  /* the trap lands on the first item and Tab cannot leave the open menu */
  await expect(menu.getByRole('menuitem', { name: 'Move to shelf' })).toBeFocused()
  for (let step = 1; step <= 5; step += 1) {
    await page.keyboard.press('Tab')
    const inside = await page.evaluate(
      () => document.querySelector('[role="menu"]')?.contains(document.activeElement) ?? false,
    )
    expect(inside, `Tab ${step} left the dropdown menu`).toBe(true)
  }

  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(opener).toBeFocused()
})

/**
 * `Popover` is an overlay too: the shared trap takes the first control inside
 * the panel, `Shift+Tab` cannot escape to the page behind it, and an outside
 * click closes the panel and hands focus back to the trigger.
 */
test('the popover keeps the keyboard inside and returns focus on an outside click', async ({ page }) => {
  await page.goto('/components')

  const opener = specimen(page, 'popover').getByRole('button', { name: 'Filter library' })
  await opener.click()

  const panel = page.getByRole('dialog', { name: 'Filter library' })
  await expect(panel).toBeVisible()
  await expect
    .poll(() =>
      page.evaluate(() => {
        const dialog = document.querySelector('[role="dialog"][aria-label="Filter library"]')
        return Boolean(dialog && dialog.contains(document.activeElement))
      }),
    )
    .toBe(true)

  await page.keyboard.press('Shift+Tab')
  const inside = await page.evaluate(() => {
    const dialog = document.querySelector('[role="dialog"][aria-label="Filter library"]')
    return dialog ? dialog.contains(document.activeElement) : false
  })
  expect(inside, 'Shift+Tab left the popover panel').toBe(true)

  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
  await expect(opener).toBeFocused()

  await opener.click()
  await expect(panel).toBeVisible()
  await expect(panel.getByRole('button', { name: 'Close' })).toBeFocused()
  await page.locator('h1').first().click()
  await expect(panel).toHaveCount(0)
  await expect(opener).toBeFocused()
})

/**
 * The crescent motif cuts its shape out with the jacket's own tone; the
 * cut-out circle has to paint that background, not inherit `fill="none"`.
 */
test('the crescent cover cut-out paints the jacket tone', async ({ page }) => {
  await page.goto('/components')

  const result = await specimen(page, 'cover').evaluate((section) => {
    const circle = section.querySelector<SVGCircleElement>('circle[fill="var(--cover-bg)"]')
    const cover = circle?.closest<HTMLElement>('.cover')
    return {
      computedFill: circle ? getComputedStyle(circle).fill : null,
      coverBackground: cover ? getComputedStyle(cover).backgroundColor : null,
    }
  })
  expect(result.coverBackground).toBeTruthy()
  expect(result.computedFill, 'the crescent cut-out must paint the jacket tone').toBe(
    result.coverBackground,
  )
})

/**
 * A chapter with children is a disclosure: the collapse button reads out its
 * state and points at the nested list it controls.
 */
test('the table of contents collapse button is an accessible disclosure', async ({ page }) => {
  await page.goto('/components')

  const toc = specimen(page, 'toc')
  const collapse = toc.getByRole('button', { name: 'Collapse Part One' })
  await expect(collapse).toBeVisible()
  await expect(collapse).toHaveAttribute('aria-expanded', 'true')

  const controls = await collapse.getAttribute('aria-controls')
  expect(controls, 'the collapse button has no aria-controls').toBeTruthy()
  const listId = await collapse.evaluate((button) => {
    const id = button.getAttribute('aria-controls')
    const list = id ? document.getElementById(id) : null
    return list?.tagName === 'UL' ? id : null
  })
  expect(listId, 'aria-controls does not name the nested list').toBe(controls)

  await collapse.click()
  const expand = toc.getByRole('button', { name: 'Expand Part One' })
  await expect(expand).toHaveAttribute('aria-expanded', 'false')
  await expect(expand).toHaveAttribute('aria-controls', controls!)
})

/**
 * The theme is two sets of CSS variables, not two sets of components: toggling
 * dark has to change the values a surface reads, which is what a class on
 * `<html>` alone would not prove.
 */
test('the dark theme swaps the variables a surface reads', async ({ page }) => {
  await page.goto('/components')

  const value = (name: string) =>
    page.evaluate(
      (property) => getComputedStyle(document.documentElement).getPropertyValue(property).trim(),
      name,
    )
  const surface = (selector: string) =>
    page.locator(selector).evaluate((element) => getComputedStyle(element).backgroundColor)

  const light = {
    canvas: await value('--canvas'),
    body: await surface('body'),
    card: await surface('section[id="button"] > div'),
  }
  expect(light.canvas).not.toBe('')

  const toggle = page.getByRole('banner').getByRole('group', { name: 'Color theme' })
  await toggle.getByRole('button', { name: 'Dark theme' }).click()

  await expect(page.locator('html')).toHaveClass(/dark/)
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect(toggle.getByRole('button', { name: 'Dark theme' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )

  /* the variable and the two surfaces drawn from it all moved */
  await expect.poll(() => value('--canvas')).not.toBe(light.canvas)
  await expect.poll(() => surface('body')).not.toBe(light.body)
  await expect.poll(() => surface('section[id="button"] > div')).not.toBe(light.card)

  /* and it goes back, so the toggle is a choice and not a one-way trip */
  await toggle.getByRole('button', { name: 'Light theme' }).click()
  await expect(page.locator('html')).not.toHaveClass(/dark/)
  await expect.poll(() => value('--canvas')).toBe(light.canvas)
  await expect.poll(() => surface('body')).toBe(light.body)
})
