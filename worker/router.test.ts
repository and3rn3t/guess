import { describe, expect, it } from 'vitest'
import { createRouter } from './router'

const route = createRouter({
  '../functions/api/images/[[path]].ts': { onRequestGet: () => new Response('image') },
  '../functions/api/items/[id].ts': {
    onRequestGet: () => new Response('one item'),
    onRequestDelete: () => new Response('deleted'),
  },
  '../functions/api/items/[id]/history.ts': { onRequest: () => new Response('history') },
  '../functions/api/items/index.ts': { onRequestGet: () => new Response('all items') },
  '../functions/api/items/newest.ts': { onRequestGet: () => new Response('newest') },
})

async function answer(method: string, pathname: string) {
  const found = route(method, pathname)
  if (!found) return null
  const response = await found.handler({} as never)
  return { text: await response.text(), params: found.params }
}

describe('router', () => {
  it('turns file names into addresses, with or without a slash at the end', async () => {
    expect(await answer('GET', '/api/items')).toEqual({ text: 'all items', params: {} })
    expect(await answer('GET', '/api/items/')).toEqual({ text: 'all items', params: {} })
  })

  it('hands over the part of the address that a file name leaves open', async () => {
    expect(await answer('GET', '/api/items/7')).toEqual({ text: 'one item', params: { id: '7' } })
    expect(await answer('POST', '/api/items/7/history')).toEqual({
      text: 'history',
      params: { id: '7' },
    })
    expect(await answer('GET', '/api/images/cats/tom.webp')).toEqual({
      text: 'image',
      params: { path: ['cats', 'tom.webp'] },
    })
    expect(await answer('GET', '/api/images')).toEqual({ text: 'image', params: {} })
  })

  it('prefers a fixed name over an open one', async () => {
    expect((await answer('GET', '/api/items/newest'))?.text).toBe('newest')
  })

  it('answers only the methods a file has', async () => {
    expect((await answer('DELETE', '/api/items/7'))?.text).toBe('deleted')
    expect(await answer('POST', '/api/items')).toBeNull()
  })

  it('leaves every other address to the app', async () => {
    expect(await answer('GET', '/')).toBeNull()
    expect(await answer('GET', '/api')).toBeNull()
    expect(await answer('GET', '/api/items/7/history/more')).toBeNull()
  })

  it('answers only the exact address', async () => {
    expect(await answer('GET', '//api/items')).toBeNull()
    expect(await answer('GET', '/api//items')).toBeNull()
    expect(await answer('GET', '/API/items')).toBeNull()
    expect(await answer('GET', '/api/%69tems')).toBeNull()
  })
})
