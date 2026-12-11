/// <reference types="node" />
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  borderWidth,
  brand,
  colors,
  duration,
  objects,
  radius,
  space,
  tracking,
  type as typeScale,
  z,
} from '../theme/tokens.ts'

const HEX = /^#[0-9a-f]{6}$/i

test('12px is the floor: no type step is smaller', () => {
  for (const [token, step] of Object.entries(typeScale)) {
    assert.ok(step.fontSize >= 12, `type.${token} is ${step.fontSize}px`)
    assert.ok(step.lineHeight > 0, `type.${token} has no line-height`)
  }
})

test('the sheet scale is complete, from eyebrow to hero', () => {
  assert.deepEqual(Object.keys(typeScale).sort(), [
    'body',
    'caption',
    'display',
    'eyebrow',
    'headline',
    'hero',
    'lead',
    'meta',
    'subtitle',
    'title',
    'title-sm',
  ])
})

test('both modes carry the same semantic colours, and every one is a hex', () => {
  assert.deepEqual(Object.keys(colors.light).sort(), Object.keys(colors.dark).sort())

  for (const [token, value] of Object.entries(colors.light)) {
    assert.match(value, HEX, `colors.light.${token}`)
  }
  for (const [token, value] of Object.entries(colors.dark)) {
    assert.match(value, HEX, `colors.dark.${token}`)
  }
})

test('the semantic surfaces the screens paint with are all there', () => {
  for (const token of [
    'canvas',
    'paper',
    'shell',
    'page',
    'ink',
    'ink-soft',
    'ink-muted',
    'line',
    'accent',
    'on-accent',
    'wash',
    'danger',
    'plank',
    'plank-top',
    'scrim',
  ]) {
    assert.ok(token in colors.light, `colors.light.${token} is missing`)
    assert.ok(token in colors.dark, `colors.dark.${token} is missing`)
  }
})

test('the five brand colours are the palette, and the objects keep theirs', () => {
  assert.deepEqual(Object.keys(brand).sort(), ['axolotl', 'jet', 'morning', 'opal', 'vanilla'])
  for (const value of Object.values(brand)) assert.match(value, HEX)

  assert.match(objects['cover-paper'], HEX)
  assert.match(objects['cover-accent'], HEX)
  assert.match(objects.reader.night.bg, HEX)
})

test('space, radius and borders are positive numbers', () => {
  for (const value of Object.values(space)) assert.ok(value > 0)
  assert.equal(Math.min(...Object.values(space)), 4)
  assert.equal(Math.max(...Object.values(space)), 64)

  for (const value of Object.values(radius)) assert.ok(value > 0)
  for (const value of Object.values(borderWidth)) assert.ok(value > 0)
})

test('tracking is em, so a component multiplies it by its font size', () => {
  for (const value of Object.values(tracking)) {
    assert.ok(Math.abs(value) < 1, `${value} is not an em value`)
  }
})

test('durations are milliseconds and layers are ordered', () => {
  for (const value of Object.values(duration)) assert.ok(value >= 100)
  assert.ok(z.header < z.popover)
  assert.ok(z.popover < z.overlay)
})
