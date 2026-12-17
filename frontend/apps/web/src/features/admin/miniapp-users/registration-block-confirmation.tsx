import { RequiredField, RequiredLabel } from '../../../shared/required-label'
import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Alert, Button, Checkbox, Input, Modal, Space } from 'antd'
import { registrationBlockApi, registrationBlocksKey } from './api/client'
import type { RegistrationBlock } from './api/contract'
import { notifySuccess } from '../../../shared/notify'
import { refreshAfterWrite } from '../../../shared/refresh-after-write'
import { useOperationScope } from '../../../shared/use-operation-scope'
import { GovernanceSubjectView, resolvedSubject } from './governance-subject'

type Target = { kind: 'create'; id: string; nickname: string; school: string }
  | { kind: 'revoke'; block: RegistrationBlock; origin: string }

export function RegistrationBlockConfirmation({ target, onClose, refresh }: {
  target: Target; onClose: () => void; refresh: () => Promise<unknown>
}) {
  const cache = useQueryClient()
  const [reason, setReason] = useState('')
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [evidence, setEvidence] = useState('')
  const [checked, setChecked] = useState(false)
  const [error, setError] = useState('')
  const [stage, setStage] = useState<'confirm' | 'reload' | 'committed'>('confirm')
  const [busy, setBusy] = useState(false)
  const locked = useRef(false)
  const creating = target.kind === 'create'
  const subject = creating ? undefined : target.block.subject
  const accountId = resolvedSubject(subject) ? subject.account_id : undefined
  const capture = useOperationScope(creating ? target.id : target.block.id)
  const title = creating ? '禁止该微信身份注册' : '解除禁令'
  const phrase = creating ? '确认禁止注册' : '确认解除禁令'
  const valid = !!reason.trim() && !!password && confirmation.trim() === phrase
    && (creating || Boolean(accountId && checked && /^[a-z0-9][a-z0-9._/-]{0,79}$/i.test(evidence.trim())))

  async function reload(active: () => boolean, committed: boolean) {
    const ok = await refreshAfterWrite(refresh, () => {
      if (active()) setError(committed ? '禁令操作已完成，列表刷新失败，请重试刷新。' : '重新加载失败，请重试刷新。')
    })
    if (ok && active()) onClose()
  }

  async function submit() {
    if (locked.current || (stage === 'confirm' && !valid)) return
    const active = capture()
    locked.current = true
    setBusy(true)
    setError('')
    try {
      if (stage !== 'confirm') {
        await reload(active, stage === 'committed')
        return
      }
      let createdId: string | undefined
      try {
        if (target.kind === 'create') createdId = (await registrationBlockApi.createRegistrationBlock(target.id, reason.trim(), password)).id
        else if (accountId) await registrationBlockApi.revokeRegistrationBlock(target.block.id, {
          revision: target.block.revision, reason: reason.trim(), admin_password: password,
          expected_source_account_id: accountId, evidence_ref: evidence.trim(),
        })
        else return
      } catch (failure) {
        if (!active()) return
        const status = (failure as { status?: number } | null)?.status
        if (status === 409 || !status || status >= 500) {
          setStage('reload')
          setError(status === 409 ? '记录已变更。请重新加载并核对后再操作。' : '未能确认操作结果。请重新加载并核对，勿重复提交。')
        } else setError(failure instanceof Error ? failure.message : '操作失败')
        return
      }
      void cache.invalidateQueries({ queryKey: registrationBlocksKey, refetchType: 'none' })
      if (creating) {
        void cache.invalidateQueries({ queryKey: ['linjian', 'miniapp-users'], refetchType: 'none' })
        void cache.invalidateQueries({ queryKey: ['linjian', 'miniapp-user'], refetchType: 'none' })
      }
      if (!active()) return
      notifySuccess(createdId ? `微信身份注册禁令已建立：${createdId}` : '该条注册禁令已解除')
      setReason('')
      setPassword('')
      setConfirmation('')
      setStage('committed')
      await reload(active, true)
    } finally {
      locked.current = false
      if (active()) { setBusy(false); setPassword('') }
    }
  }

  return <Modal open title={title} onCancel={() => { if (!locked.current) onClose() }} closable={!busy}
    keyboard={!busy} mask={{ closable: false }} footer={<Space>
      <Button disabled={busy} onClick={onClose}>{stage === 'confirm' ? '取消' : '关闭'}</Button>
      <Button type="primary" danger={creating && stage === 'confirm'} disabled={stage === 'confirm' && !valid}
        loading={busy} onClick={() => void submit()}>{stage === 'confirm' ? title : '重试刷新'}</Button>
    </Space>}>
    <Space orientation="vertical" style={{ width: '100%' }}>
      {creating ? <p>目标账号：{target.nickname} · {target.id} · {target.school}</p>
        : <><GovernanceSubjectView subject={subject} detail /><p>禁令编号：{target.block.id} · {target.origin} · {target.block.reason}</p></>}
      {error && <Alert type={stage === 'committed' ? 'warning' : 'error'} title={error} />}
      {stage === 'confirm' && <>
        <Alert type="warning" title={creating
          ? '将禁止该微信身份重新注册，同时封禁此小程序账号并撤销会话。注销账号不会解除禁令。'
          : '只解除这一条记录，不解封原账号。若同一微信身份还有其他生效禁令，仍不能重新注册。'} />
        {!creating && <>
          <RequiredField label="处置依据编号">{field => <Input {...field} placeholder="处置依据编号，例如 AP-231" maxLength={80} value={evidence} disabled={busy} onChange={event => setEvidence(event.target.value)} />}</RequiredField>
          <Checkbox checked={checked} disabled={busy || !accountId} onChange={event => setChecked(event.target.checked)}><RequiredLabel>已核对可信材料与原论坛用户 ID 相符</RequiredLabel></Checkbox>
        </>}
        <RequiredField label="禁令操作原因">{field => <Input.TextArea {...field} placeholder={creating ? '填写处置原因（可附证据编号）' : '填写解除理由'} maxLength={500} value={reason} disabled={busy} onChange={event => setReason(event.target.value)} />}</RequiredField>
        <RequiredField label="当前管理员密码">{field => <Input.Password {...field} placeholder="当前管理员密码" autoComplete="current-password" value={password} disabled={busy} onChange={event => setPassword(event.target.value)} />}</RequiredField>
        <RequiredField label="禁令最终确认">{field => <Input {...field} placeholder={`请输入「${phrase}」`} value={confirmation} disabled={busy} onChange={event => setConfirmation(event.target.value)} />}</RequiredField>
      </>}
    </Space>
  </Modal>
}
