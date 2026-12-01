import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, identity, type AdminLoginCaptcha } from './api'

export function useAdminCaptcha(clearAnswer: () => void) {
  const [captcha, setCaptcha] = useState<AdminLoginCaptcha>()
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState('')
  const [cooldown, setCooldown] = useState(0)
  const request = useRef<AbortController | undefined>(undefined)
  const generation = useRef(0)
  const clear = useCallback(() => {
    setCaptcha(undefined)
    clearAnswer()
  }, [clearAnswer])
  const rateLimit = useCallback((error: unknown) => {
    if (!(error instanceof ApiError) || error.status !== 429) return false
    const seconds = error.meta?.retry_after
    setCooldown(Math.max(1, Math.min(900, typeof seconds === 'number' ? seconds : 60)))
    setMessage('请求过于频繁，请稍后重新获取验证码')
    return true
  }, [])
  const refresh = useCallback(async () => {
    const current = ++generation.current
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    clear()
    setLoading(true)
    setMessage('')
    try {
      const value = await identity.adminLoginCaptcha(controller.signal)
      if (current !== generation.current || controller.signal.aborted) return
      if (!value.id || !value.image_data_url.startsWith('data:image/png;base64,') || !(Date.parse(value.expires_at) > Date.now())) throw new Error('invalid captcha')
      setCaptcha(value)
    } catch (error) {
      if (current !== generation.current || controller.signal.aborted) return
      if (!rateLimit(error)) setMessage('验证码加载失败，请重新获取')
    } finally {
      if (current === generation.current && !controller.signal.aborted) setLoading(false)
    }
  }, [clear, rateLimit])
  useEffect(() => {
    void refresh()
    return () => { generation.current++; request.current?.abort() }
  }, [refresh])
  useEffect(() => {
    if (!captcha) return
    const timeout = setTimeout(() => {
      clear()
      setMessage('验证码已过期，请重新获取')
    }, Math.max(0, Date.parse(captcha.expires_at) - Date.now()))
    return () => clearTimeout(timeout)
  }, [captcha, clear])
  useEffect(() => {
    if (!cooldown) return
    const timeout = setTimeout(() => setCooldown(value => Math.max(0, value - 1)), 1000)
    return () => clearTimeout(timeout)
  }, [cooldown])
  async function failed(error: unknown) {
    clear()
    if (rateLimit(error)) return
    if (!(error instanceof ApiError) || error.status === 0 || error.status >= 500) {
      setMessage('请重新获取验证码后再试')
      return
    }
    await refresh()
  }
  return { captcha, loading, message, cooldown, refresh, failed }
}
