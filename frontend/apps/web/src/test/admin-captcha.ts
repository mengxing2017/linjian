export function captchaResponse(id = 'challenge', expiresIn = 120000) {
  return Response.json({ data: { type: 'admin-login-captchas', id, attributes: {
    image_data_url: `data:image/png;base64,${btoa(id)}`,
    expires_at: new Date(Date.now() + expiresIn).toISOString(),
  } } }, { headers: { 'Content-Type': 'application/vnd.api+json' } })
}

export function withAdminCaptcha(fetcher: (path: string, options?: RequestInit) => Promise<Response>) {
  return (path: string, options?: RequestInit) => path === '/api/v1/auth/admin-login-captchas'
    ? Promise.resolve(captchaResponse()) : fetcher(path, options)
}
