import { ref } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import { redirectToLogin } from './auth-navigation'

export function useLoginRedirect() {
  const checking = ref(false)
  const error = ref('')
  async function retry() {
    checking.value = true
    error.value = ''
    try { await redirectToLogin() }
    catch { error.value = '登录页未能打开，请重试' }
    finally { checking.value = false }
  }
  onShow(retry)
  return { checking, error, retry }
}
