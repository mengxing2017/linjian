import { lazy, Suspense } from 'react'
import { SessionGate } from '../../identity'

const WorkspaceShell = lazy(() => import('./workspace-shell').then(module => ({ default: module.WorkspaceShell })))
export function Workspace() {
  return (
    <SessionGate showSessionBar={false}>
      {(user, logout) => <Suspense fallback={<main className="loading" role="status">正在加载工作空间…</main>}>
        <WorkspaceShell user={user} logout={logout} />
      </Suspense>}
    </SessionGate>
  )
}
