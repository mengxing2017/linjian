import { useEffect, useRef } from 'react'
import { useQuery, type UseQueryResult } from '@tanstack/react-query'
import { Alert, Button, Card, Empty, Spin } from 'antd'
import { browserClient, createSchoolPermissionsClient, type MemberPermissions, type School } from './api'
import { roleLabel, validPermissionTree } from './member-permission-draft'

const permissionsApi = createSchoolPermissionsClient(browserClient)

export function MyPermissions({ school, accountId, authorization }: {
  school: School
  accountId: string
  authorization: UseQueryResult<MemberPermissions>
}) {
  const snapshot = authorization.isSuccess && authorization.data.id === accountId && authorization.data.school_id === school.id
    ? authorization.data : undefined
  const { refetch: refetchMine } = authorization
  const directory = useQuery({
    queryKey: ['linjian', 'my-permission-catalog', accountId, school.id],
    queryFn: ({ signal }) => permissionsApi.catalog(school.id, signal),
    enabled: Boolean(snapshot),
    retry: false,
  })
  const { refetch: refetchDirectory } = directory
  const catalog = directory.isSuccess ? directory.data : undefined
  const mismatch = snapshot && catalog && snapshot.catalog_version !== catalog.catalog_version
    ? JSON.stringify([snapshot.catalog_version, catalog.catalog_version]) : undefined
  const retried = useRef<string>(undefined)
  useEffect(() => {
    if (!mismatch) { retried.current = undefined; return }
    if (retried.current === mismatch) return
    retried.current = mismatch
    void Promise.all([refetchMine(), refetchDirectory()])
  }, [mismatch, refetchMine, refetchDirectory])

  if (authorization.isPending) return <Spin description="正在加载本人权限" />
  if (!snapshot) return <Alert type="error" title="无法读取本人权限" action={<Button onClick={() => void refetchMine()}>重试</Button>} />
  if (directory.isPending || (mismatch && (authorization.isFetching || directory.isFetching))) return <Spin description="正在加载权限目录" />
  if (!catalog || mismatch || !validPermissionTree(catalog.tree, catalog.permissions)) return <Alert type="error" title={mismatch ? '权限目录版本不一致' : '无法读取权限目录'} action={<Button onClick={() => void Promise.all([refetchMine(), refetchDirectory()])}>重试</Button>} />

  const effective = new Set(snapshot.effective_permissions)
  const names = new Map(catalog.permissions.map(permission => [permission.key, permission.name]))
  const categories = catalog.tree.categories.flatMap(category => {
    const modules = category.modules.flatMap(module => {
      const keys = module.permission_keys.filter(key => effective.has(key))
      return keys.length ? [{ ...module, keys }] : []
    })
    return modules.length ? [{ ...category, modules }] : []
  })
  return <Card>
    <dl>
      <dt>当前学校</dt><dd>{school.name}</dd>
      <dt>账号</dt><dd>{snapshot.display_name} / {snapshot.username}</dd>
      <dt>后台角色</dt><dd>{roleLabel(snapshot.role)}</dd>
    </dl>
    {categories.map(category => <section key={category.id}>
      <h2>{category.label}</h2>
      {category.modules.map(module => <section key={module.id}>
        <h3>{module.label}</h3>
        <ul>{module.keys.map(key => <li key={key}>{names.get(key) ?? key}</li>)}</ul>
      </section>)}
    </section>)}
    {!categories.length && <Empty description="当前账号在本校没有有效业务权限" />}
  </Card>
}
