import { describe, expect, it } from 'vitest'
import { isMixedContent, normalizeServerUrl } from './server'

describe('normalizeServerUrl', () => {
  it('accepts https and http URLs and trims trailing slashes', () => {
    expect(normalizeServerUrl('https://my-computer.tail1234.ts.net/')).toBe('https://my-computer.tail1234.ts.net')
    expect(normalizeServerUrl('http://192.168.1.50:4875///')).toBe('http://192.168.1.50:4875')
    expect(normalizeServerUrl('  https://music.example.com/orbit/  ')).toBe('https://music.example.com/orbit')
  })

  it('defaults to https:// when the scheme is omitted', () => {
    expect(normalizeServerUrl('my-computer.tail1234.ts.net')).toBe('https://my-computer.tail1234.ts.net')
  })

  it('rejects blank or non-http values', () => {
    expect(normalizeServerUrl('')).toBeNull()
    expect(normalizeServerUrl('   ')).toBeNull()
    expect(normalizeServerUrl('ftp://example.com')).toBeNull()
  })
})

describe('isMixedContent', () => {
  it('flags http:// servers when the app itself is on https://', () => {
    expect(isMixedContent('http://192.168.1.50:4875', 'https:')).toBe(true)
    expect(isMixedContent('http://my-pc:4875', 'https:')).toBe(true)
  })

  it('allows https:// servers, localhost, or http:// pages', () => {
    expect(isMixedContent('https://my-pc.tail1234.ts.net', 'https:')).toBe(false)
    expect(isMixedContent('http://localhost:4875', 'https:')).toBe(false)
    expect(isMixedContent('http://127.0.0.1:4875', 'https:')).toBe(false)
    expect(isMixedContent('http://192.168.1.50:4875', 'http:')).toBe(false)
  })
})
