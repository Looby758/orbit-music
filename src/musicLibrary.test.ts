import { describe, expect, it } from 'vitest'
import { splitArtists } from './musicLibrary'

describe('songs with several artists', () => {
  it('splits the artist tag into each artist', () => {
    expect(splitArtists('Drake, Future & Travis Scott')).toEqual(['Drake', 'Future', 'Travis Scott'])
    expect(splitArtists('Calvin Harris feat. Rihanna')).toEqual(['Calvin Harris', 'Rihanna'])
    expect(splitArtists('Dua Lipa (feat. DaBaby)')).toEqual(['Dua Lipa', 'DaBaby'])
    expect(splitArtists('Fred again.. x Skrillex')).toEqual(['Fred again..', 'Skrillex'])
  })

  it('keeps bands as one artist', () => {
    for (const band of ['AC/DC', 'Simon & Garfunkel', 'Tyler, The Creator', 'Bob Marley & The Wailers', '(G)I-DLE']) expect(splitArtists(band)).toEqual([band])
  })
})
