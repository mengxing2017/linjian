import { computed, ref } from 'vue'
import { session } from '../../../../features/identity/session'
import { requireSchool, schoolContext, scopeKey } from '../../../../features/school-context/context'
import { validCommunityUserId } from '../../../../features/community/user-home-navigation'

export function useCancelledHomeScope(routeSchool: () => string) {
  const readyScope = ref('')
  const loading = ref(false)
  let generation = 0
  const matchesBinding = () => validCommunityUserId(routeSchool()) && routeSchool() === session.user?.bound_school_id
  const available = computed(() => readyScope.value === scopeKey() && matchesBinding() && routeSchool() === schoolContext.id)

  function reset() { generation++; readyScope.value = ''; loading.value = false }

  async function show() {
    reset()
    if (!matchesBinding()) return
    const turn = generation, school = routeSchool(), user = session.user?.id
    loading.value = true
    try {
      if (await requireSchool(school) && turn === generation && routeSchool() === school &&
          schoolContext.id === school && session.user?.id === user && matchesBinding()) readyScope.value = scopeKey()
    } finally { if (turn === generation) loading.value = false }
  }

  return { available, loading, reset, show }
}
