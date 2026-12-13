import { useState } from 'react'
import { Tabs } from 'antd'
import { RegistrationBlocks } from './registration-blocks'
import { CancellationReviews } from './cancellation-reviews'

export function MiniappAccountGovernance({ onLocate }: { onLocate: () => void }) {
  const [blocksPage, setBlocksPage] = useState(1)
  const [reviewsPage, setReviewsPage] = useState(1)
  return <Tabs destroyOnHidden items={[
    { key: 'blocks', label: '微信注册禁令', children: <RegistrationBlocks page={blocksPage} setPage={setBlocksPage} onLocate={onLocate} /> },
    { key: 'reviews', label: '注销清理复核', children: <CancellationReviews page={reviewsPage} setPage={setReviewsPage} /> },
  ]} />
}
