import { RequiredLabel } from '../../../shared/required-label'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Alert, Button, InputNumber, Select, Spin, Switch } from 'antd'
import { useEffect, useRef, useState } from 'react'
import { notifySuccess } from '../../../shared/notify'
import { useUnsavedChanges } from '../../../shared/unsaved-changes'
import { useSchoolPermission } from '../workspace/permissions-context'
import { hotRankingApi, type HotRankingSettings } from './api'
import { HotRankingPreviewDrawer } from './hot-ranking-preview'
import { errorMessage, hotRankingKey, isVersionConflict, periodOptions } from './hot-ranking-shared'
import './hot-ranking.css'

type EditableSettings = Omit<HotRankingSettings, 'week_limit' | 'month_limit'> & {
  week_limit: number | null
  month_limit: number | null
}

function isValidLimit(value: number | null): value is number {
  return value !== null && Number.isInteger(value) && value >= 1 && value <= 20
}

function validSettings(value: EditableSettings): HotRankingSettings | undefined {
  if (!isValidLimit(value.week_limit) || !isValidLimit(value.month_limit)) return undefined
  return { ...value, week_limit: value.week_limit, month_limit: value.month_limit }
}

function sameFields(first: EditableSettings, second: HotRankingSettings) {
  return first.week_enabled === second.week_enabled && first.month_enabled === second.month_enabled
    && first.week_limit === second.week_limit && first.month_limit === second.month_limit
    && first.default_period === second.default_period
}

export function HotRankingConfiguration({ school }: { school: string }) {
  const canManage = useSchoolPermission()('operation.hot-ranking.manage')
  const setUnsaved = useUnsavedChanges()
  const client = useQueryClient()
  const settingsKey = [...hotRankingKey(school), 'settings']
  const settings = useQuery({ queryKey: settingsKey, queryFn: ({ signal }) => hotRankingApi.settings(school, signal), retry: false })
  const [draft, setDraft] = useState<EditableSettings>()
  const [previewOpen, setPreviewOpen] = useState(false)
  const [failure, setFailure] = useState('')
  const [conflict, setConflict] = useState(false)
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const current = draft ?? settings.data
  const validated = current && validSettings(current)
  const dirty = Boolean(draft)

  useEffect(() => {
    setUnsaved(dirty)
    return () => setUnsaved(false)
  }, [dirty, setUnsaved])

  function changeSettings(patch: Partial<EditableSettings>) {
    if (!current || !settings.data || conflict || pending.current) return
    const next = { ...current, ...patch }
    if (!next.week_enabled && !next.month_enabled) next.default_period = null
    else if (!next.month_enabled) next.default_period = 'week'
    else if (!next.week_enabled) next.default_period = 'month'
    setDraft(sameFields(next, settings.data) ? undefined : next)
    setFailure('')
    setPreviewOpen(false)
  }

  async function publish() {
    if (!canManage || !draft || !validated || conflict || pending.current) return
    pending.current = true
    setBusy(true)
    setFailure('')
    try {
      await client.cancelQueries({ queryKey: settingsKey })
      const saved = await hotRankingApi.saveSettings(school, validated)
      client.setQueryData(settingsKey, saved)
      setDraft(undefined)
      setPreviewOpen(false)
      notifySuccess('榜单配置已发布')
      void client.invalidateQueries({ queryKey: [...hotRankingKey(school), 'preview'] })
    } catch (error) {
      setConflict(isVersionConflict(error))
      setFailure(errorMessage(error))
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  async function reload() {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    try {
      await settings.refetch({ throwOnError: true })
      setDraft(undefined)
      setConflict(false)
      setFailure('')
      notifySuccess('已加载最新配置，请核对后重新修改')
    } catch (error) {
      setFailure(errorMessage(error))
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  const disabled = !canManage || busy || conflict
  return <section className="hot-ranking-card" aria-label="榜单配置">
    <div className="hot-ranking-toolbar hot-ranking-toolbar--settings">
      <Button disabled={!validated || conflict || busy} onClick={() => setPreviewOpen(true)}>榜单预览</Button>
      {canManage && <Button type="primary" loading={busy && !conflict} disabled={!dirty || !validated || disabled} onClick={() => void publish()}>发布配置</Button>}
    </div>
    {failure && <Alert className="hot-ranking-within-card" type="error" showIcon title={failure}
      action={conflict && <Button loading={busy} onClick={() => void reload()}>加载最新版本</Button>} />}
    {settings.isError && !conflict && !failure && <Alert className="hot-ranking-within-card" type="error" showIcon title={errorMessage(settings.error)}
      action={<Button loading={settings.isFetching} onClick={() => void settings.refetch()}>重试</Button>} />}
    {settings.isPending && <div className="hot-ranking-within-card"><Spin /></div>}
    {current && <div className="hot-ranking-form">
      {periodOptions.map(({ value, label }) => <div className="hot-ranking-setting" key={value}>
        <strong>{label}</strong>
        <div className="hot-ranking-inline-field"><Switch aria-label={`启用${label}`} checked={current[`${value}_enabled`]} disabled={disabled}
          onChange={checked => changeSettings({
            [`${value}_enabled`]: checked,
            ...(!checked && !isValidLimit(current[`${value}_limit`]) && { [`${value}_limit`]: settings.data?.[`${value}_limit`] }),
          })} />启用</div>
        <div className="hot-ranking-inline-field"><RequiredLabel required={canManage && current[`${value}_enabled`]}>展示条数</RequiredLabel><InputNumber aria-required={canManage && current[`${value}_enabled`]} aria-label={`${label}展示条数`} min={1} max={20} precision={0}
          status={isValidLimit(current[`${value}_limit`]) ? undefined : 'error'} value={current[`${value}_limit`]}
          disabled={disabled || !current[`${value}_enabled`]} onChange={limit => changeSettings({ [`${value}_limit`]: limit })} /></div>
      </div>)}
      <div className="hot-ranking-setting">
        <strong>首页默认榜</strong>
        <Select className="hot-ranking-default" aria-label="首页默认榜" placeholder="无默认榜" value={current.default_period ?? undefined}
          disabled={disabled || !current.week_enabled || !current.month_enabled} options={periodOptions}
          onChange={value => changeSettings({ default_period: value })} />
      </div>
    </div>}
    {previewOpen && validated && <HotRankingPreviewDrawer school={school} settings={validated}
      draftSettings={canManage && dirty ? validated : undefined} onClose={() => setPreviewOpen(false)} />}
  </section>
}
