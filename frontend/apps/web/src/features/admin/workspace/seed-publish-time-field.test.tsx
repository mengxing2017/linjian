import { useState } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { SeedPublishTimeField } from './seed-publish-time-field'
import { fromBeijingInput } from '../../../shared/beijing-time'

afterEach(cleanup)

function show(initial = '2099-01-31T09:30', disabled = false) {
  const dirty = vi.fn()
  const validity = vi.fn()
  function Field() {
    const [value, setValue] = useState(initial)
    return <><SeedPublishTimeField value={value} label="展示时间" disabled={disabled}
      onChange={setValue} onDirty={dirty} onValidityChange={validity} />
      <span data-testid="iso">{fromBeijingInput(value)}</span></>
  }
  render(<Field />)
  return { dirty, validity }
}

it('accepts future times and applies hour/minute selection without a confirm button', () => {
  show()
  expect(screen.getByText('待展示：到设定时间且审核通过后对用户可见')).toBeTruthy()
  fireEvent.change(screen.getByLabelText('展示时间 小时'), { target: { value: '10' } })
  fireEvent.change(screen.getByLabelText('展示时间 分钟'), { target: { value: '17' } })
  expect(screen.getByTestId('iso').textContent).toBe('2099-01-31T02:17:00.000Z')
  expect(screen.queryByRole('button', { name: '确定' })).toBeNull()
})

it('clamps month ends and renders future leap years correctly', () => {
  show()
  fireEvent.click(screen.getByLabelText('展示时间 选择日期'))
  fireEvent.change(screen.getByLabelText('展示时间 月份'), { target: { value: '2' } })
  expect(screen.getByTestId('iso').textContent).toBe('2099-02-28T01:30:00.000Z')
  fireEvent.change(screen.getByLabelText('展示时间 年份'), { target: { value: '2104' } })
  fireEvent.click(screen.getByRole('button', { name: '展示时间 2104年2月29日' }))
  expect(screen.getByTestId('iso').textContent).toBe('2104-02-29T01:30:00.000Z')
})

it('marks empty/invalid years dirty without converting or committing the stale value', () => {
  const { dirty, validity } = show()
  fireEvent.click(screen.getByLabelText('展示时间 选择日期'))
  fireEvent.change(screen.getByLabelText('展示时间 年份'), { target: { value: '' } })
  expect(dirty).toHaveBeenCalled()
  expect(validity).toHaveBeenLastCalledWith(false)
  expect(screen.getByRole('alert').textContent).toContain('有效年份')
  expect((screen.getByLabelText('展示时间 小时') as HTMLSelectElement).disabled).toBe(true)
  expect(screen.getByTestId('iso').textContent).toBe('2099-01-31T01:30:00.000Z')
  fireEvent.change(screen.getByLabelText('展示时间 年份'), { target: { value: '2100' } })
  expect(validity).toHaveBeenLastCalledWith(true)
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.getByTestId('iso').textContent).toBe('2100-01-31T01:30:00.000Z')
})

it('does not allow editing while disabled', () => {
  show('2099-01-31T09:30', true)
  expect(screen.getByRole('group', { name: '展示时间' }).hasAttribute('disabled')).toBe(true)
  fireEvent.click(screen.getByLabelText('展示时间 选择日期'))
  expect(screen.getByLabelText('展示时间 选择日期').closest('details')?.open).toBe(false)
})

it('accepts past dates without claiming that approval has already happened', () => {
  show('2000-01-01T00:00')
  expect(screen.getByText('已到展示时间：提交并审核通过后对用户可见')).toBeTruthy()
})
