import { RequiredLabel } from '../../../shared/required-label'
import { Alert, Input, Space, Typography } from 'antd'
import { advertisementContentError, normalizeAdvertisement } from './api'

export function AdvertisementEditor({ content, readOnly, onChange }: { content: string; readOnly: boolean; onChange: (content: string) => void }) {
  const normalized = normalizeAdvertisement(content)
  const error = advertisementContentError(content)
  return <Space orientation="vertical" style={{ width: '100%' }}>
    <label htmlFor="school-advertisement-content"><RequiredLabel>广告文案</RequiredLabel></label>
    <Input.TextArea aria-required id="school-advertisement-content" aria-describedby="school-advertisement-count" autoSize={{ minRows: 3, maxRows: 5 }} value={content} readOnly={readOnly} onChange={event => onChange(event.target.value)} />
    <Typography.Text id="school-advertisement-count" type={error && content ? 'danger' : 'secondary'}>{Array.from(normalized).length} / 50 个 Unicode 字符；仅支持单段文字</Typography.Text>
    {content && error && <Alert type="warning" title={error} />}
    <Typography.Text strong>消息尾部示意</Typography.Text>
    <pre aria-label="消息尾部示意" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', margin: 0 }}>{`原有完整消息（示例）${normalized ? `\n\n${normalized}` : ''}`}</pre>
    <Typography.Text type="secondary">总长超过 200 个 Unicode 字符时整段省略广告，不截断原消息或链接。示意不代表实际追加或送达。</Typography.Text>
  </Space>
}
