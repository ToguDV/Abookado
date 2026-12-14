import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

/**
 * The in-container proxy recipe has to name a hostname Docker's network DNS
 * actually answers. Compose aliases a service on its network by the service
 * key (`api`), not by the project name (`library`); joining the network and
 * forwarding to the project name fails name resolution (ADR-0049 only fixes
 * the project network's name).
 */

const COMPOSE = new URL('../docker-compose.yml', import.meta.url)
const DOC = new URL('../docs/DEPLOYMENT.md', import.meta.url)

/** Service keys under the top-level `services:` block, plus declared network aliases. */
function composeHostnames(): { services: string[]; aliases: string[] } {
  const text = readFileSync(COMPOSE, 'utf8')
  const lines = text.split('\n')
  const start = lines.findIndex((line) => /^services:\s*$/.test(line))
  assert.notEqual(start, -1, 'docker-compose.yml has a top-level services block')

  const services: string[] = []
  for (let index = start + 1; index < lines.length; index++) {
    const line = lines[index]
    if (/^\S/.test(line)) break
    const match = /^  ([A-Za-z0-9_-]+):\s*$/.exec(line)
    if (match) services.push(match[1])
  }

  const aliases: string[] = []
  for (const match of text.matchAll(/^\s+aliases:\s*\n((?:\s+-\s+\S+\s*\n)+)/gm)) {
    for (const entry of match[1].matchAll(/-\s+([A-Za-z0-9_.-]+)/g)) aliases.push(entry[1])
  }
  for (const match of text.matchAll(/^\s+aliases:\s*\[([^\]]+)\]/gm)) {
    for (const entry of match[1].split(',')) {
      const name = entry.trim()
      if (name) aliases.push(name)
    }
  }

  return { services, aliases }
}

function documentedForwardHostname(): string {
  const doc = readFileSync(DOC, 'utf8')
  const match = /\|\s*Forward Hostname \/ IP\s*\|\s*`([^`]+)`/.exec(doc)
  assert.ok(match, 'docs/DEPLOYMENT.md documents a Forward Hostname / IP row')
  return match[1]
}

test('the in-container proxy recipe names the compose service', () => {
  const { services, aliases } = composeHostnames()
  const hostname = documentedForwardHostname()
  const hostnames = [...services, ...aliases]

  assert.ok(
    hostnames.includes(hostname),
    `docs/DEPLOYMENT.md forwards to "${hostname}", but docker-compose.yml answers to ${hostnames.join(', ')}`,
  )
})

test('the compose comments point the proxy at a service hostname', () => {
  const { services, aliases } = composeHostnames()
  const hostnames = [...services, ...aliases]
  const comments = readFileSync(COMPOSE, 'utf8')
    .split('\n')
    .filter((line) => /^\s*#/.test(line))

  const targets = comments.flatMap((line) =>
    [...line.matchAll(/\b([A-Za-z0-9_-]+):8787\b/g)].map((match) => match[1]),
  )
  assert.ok(targets.length > 0, 'docker-compose.yml comments name the in-network proxy target')

  for (const target of targets) {
    assert.ok(
      hostnames.includes(target),
      `docker-compose.yml comments forward to "${target}", not a compose service name`,
    )
  }
})
