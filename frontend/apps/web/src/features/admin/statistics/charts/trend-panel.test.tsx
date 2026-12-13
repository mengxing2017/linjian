import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { TrendPanel } from './trend-panel'
import { emptyReport } from './test-fixtures'
import { ContentPanel } from '../content-panel'

vi.mock('./echarts-chart', () => ({ default: () => <div data-testid="chart-renderer" /> }))
afterEach(cleanup)

it('keeps zero trends visible and explains hiding every series', () => {
  render(<ContentPanel report={emptyReport()} comparison="none" onComparison={vi.fn()} exporting={false} canExport={false} onExport={vi.fn()} />)
  expect(screen.getByText(/所选期间可用指标均为 0/)).toBeTruthy()
  fireEvent.click(screen.getByLabelText('新增帖子'))
  fireEvent.click(screen.getByLabelText('新增评论'))
  expect(screen.getByText('请选择至少一个指标。')).toBeTruthy()
  fireEvent.click(screen.getByLabelText('参与人数'))
  expect(screen.getByRole('figure', { name: '参与人数趋势' })).toBeTruthy()
})

it('keeps mode on snapshot refresh and offers activity rates without mixing count axes', () => {
  const report = emptyReport()
  const { rerender } = render(<TrendPanel report={report} view="activity" comparison="none" />)
  fireEvent.click(screen.getByLabelText('内容参与率'))
  rerender(
    <TrendPanel report={{ ...report, id: 'new-snapshot' }} view="activity" comparison="none" />,
  )
  expect(screen.getByRole('figure', { name: '内容参与率趋势' })).toBeTruthy()
  expect(screen.getByText(/每个时段参与内容互动的注册用户数/)).toBeTruthy()
})
