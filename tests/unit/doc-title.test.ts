import { describe, expect, it } from 'vitest'
import { titleFor } from '@/components/DocTitle'

describe('document title', () => {
  it('puts the screen heading first', () => {
    expect(titleFor('Stats')).toBe('Stats · StuFood')
    expect(titleFor('  Iron:\n good sources ')).toBe('Iron: good sources · StuFood')
  })
  it('falls back to the app name', () => {
    expect(titleFor(null)).toBe('StuFood')
    expect(titleFor('')).toBe('StuFood')
    expect(titleFor('StuFood')).toBe('StuFood')
  })
})
