import { AxiosError, AxiosHeaders } from 'axios'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import request from '@/utils/request'

const { auth, push } = vi.hoisted(() => ({ auth: { token: 'A', logout: vi.fn() }, push: vi.fn() }))
vi.mock('@/stores/auth', () => ({ useAuthStore: () => auth }))
vi.mock('@/router', () => ({ default: { currentRoute: { value: { path: '/dashboard' } }, push } }))
vi.mock('@/i18n', () => ({ default: { global: { t: (key: string) => key } } }))

beforeEach(() => {
  vi.clearAllMocks()
  auth.token = 'A'
  vi.stubGlobal('localStorage', { getItem: () => auth.token })
})

describe('authenticated request lifecycle', () => {
  it.each(['same account', 'new account', 'changed tab'])('handles a late 401: %s', async (state) => {
    await expect(request.get('/me/stats', { adapter: async config => {
      expect(config.headers.Authorization).toBe('Bearer A')
      if (state === 'new account') auth.token = 'B'
      if (state === 'changed tab') vi.stubGlobal('localStorage', { getItem: () => 'B' })
      throw new AxiosError('expired', undefined, config, undefined, {
        config, status: 401, statusText: 'Unauthorized', headers: new AxiosHeaders(), data: {},
      })
    } })).rejects.toBeInstanceOf(AxiosError)
    expect(auth.logout).toHaveBeenCalledTimes(state === 'same account' ? 1 : 0)
    expect(push).toHaveBeenCalledTimes(state === 'same account' ? 1 : 0)
  })
})
