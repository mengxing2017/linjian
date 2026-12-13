import { useState } from 'react'
import { AdminPageTabs } from '../admin-page-tabs'
import { RegistrationBlocks } from './registration-blocks'
import { CancellationReviews } from './cancellation-reviews'
import type { GovernanceSearch } from './governance-search'
import type { CancellationReview, RegistrationBlock } from './api/contract'

export function MiniappAccountGovernance({ onLocate }: { onLocate: (accountId?: string) => void }) {
  const [tab, setTab] = useState('blocks')
  const [blocks, setBlocks] = useState<GovernanceSearch<RegistrationBlock['status']>>({ mode: 'account_id', value: '', page: 1 })
  const [reviews, setReviews] = useState<GovernanceSearch<CancellationReview['phase']>>({ mode: 'record_id', value: '', page: 1 })
  return <AdminPageTabs destroyOnHidden activeKey={tab} onChange={setTab} items={[
    { key: 'blocks', label: '微信注册禁令', children: <RegistrationBlocks search={blocks} onSearch={setBlocks} onLocate={onLocate}
      onReviews={accountId => { setReviews({ mode: 'account_id', value: accountId, page: 1 }); setTab('reviews') }} /> },
    { key: 'reviews', label: '注销清理复核', children: <CancellationReviews search={reviews} onSearch={setReviews}
      onBlocks={accountId => { setBlocks({ mode: 'account_id', value: accountId, page: 1 }); setTab('blocks') }} /> },
  ]} />
}
