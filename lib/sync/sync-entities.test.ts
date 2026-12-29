import { beforeEach, describe, expect, it, vi } from 'vitest'

const feed = vi.hoisted(() => ({ entities: [] as unknown[], funders: [] as unknown[] }))
vi.mock('@/lib/api/surveillance-watch', () => ({
  fetchEntities: async () => feed.entities,
  fetchFunders: async () => feed.funders,
  fetchCountries: async () => [],
  extractTextFromLexical: () => 'from feed',
}))

import { prisma } from '@/lib/db'
import { syncEntities, syncFunders } from './sync-entities'

/**
 * Eight of eleven hand-corrected types were silently undone in production by
 * this sync. Only entities linked to the feed were affected.
 */
const ai = [{ name: 'AI Powered', slug: 'ai-powered' }]

beforeEach(async () => {
  await prisma.entity.deleteMany({ where: { externalId: { startsWith: 'sw-' } } })
  feed.entities = []
  feed.funders = []
})

const typeOf = async (slug: string) => (await prisma.entity.findUniqueOrThrow({ where: { slug } })).type

describe('feed sync and hand-corrected types', () => {
  it('keeps a corrected type but still updates the other fields', async () => {
    await prisma.entity.create({
      data: { name: 'Anduril', slug: 'anduril', type: 'DEFENSE_PRIME', externalId: 'sw-a', description: 'old' },
    })
    feed.entities = [{ id: 'a', name: 'Anduril', types: ai }]
    await syncEntities()
    const e = await prisma.entity.findUniqueOrThrow({ where: { slug: 'anduril' } })
    expect(e.type).toBe('DEFENSE_PRIME')
    expect(e.description).toBe('from feed')
  })

  it('recognises the entity by its stored slug when the feed renames it', async () => {
    await prisma.entity.create({
      data: { name: 'Anduril', slug: 'anduril', type: 'DEFENSE_PRIME', externalId: 'sw-a' },
    })
    feed.entities = [{ id: 'a', name: 'Anduril Industries', types: ai }]
    await syncEntities()
    expect(await typeOf('anduril')).toBe('DEFENSE_PRIME')
  })

  it('keeps a prime that the feed lists as a funder', async () => {
    await prisma.entity.create({
      data: { name: 'Lockheed Martin', slug: 'lockheed-martin', type: 'DEFENSE_PRIME', externalId: 'sw-funder-l' },
    })
    feed.funders = [{ id: 'l', name: 'Lockheed Martin' }]
    await syncFunders()
    expect(await typeOf('lockheed-martin')).toBe('DEFENSE_PRIME')
  })

  it('creates a listed company with the corrected type', async () => {
    feed.entities = [{ id: 'b', name: 'BAE Systems', types: ai }]
    await syncEntities()
    expect(await typeOf('bae-systems')).toBe('DEFENSE_PRIME')
  })

  it('still takes the feed type for everyone else', async () => {
    await prisma.entity.create({
      data: { name: 'Otherco', slug: 'otherco', type: 'SURVEILLANCE', externalId: 'sw-o' },
    })
    feed.entities = [{ id: 'o', name: 'Otherco', types: ai }]
    await syncEntities()
    expect(await typeOf('otherco')).toBe('AI_ML')
  })
})
