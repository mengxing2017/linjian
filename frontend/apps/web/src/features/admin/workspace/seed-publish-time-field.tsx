import { useEffect, useState } from 'react'

function calendarDate(year: number, month: number, day: number) {
  const date = new Date(0)
  date.setUTCFullYear(year, month - 1, day)
  return date
}

const pad = (value: number) => String(value).padStart(2, '0')

export function SeedPublishTimeField({
  value, label, disabled, onChange, onDirty, onValidityChange,
}: {
  value: string
  label: string
  disabled: boolean
  onChange: (value: string) => void
  onDirty: () => void
  onValidityChange: (valid: boolean) => void
}) {
  const [date, time] = value.split('T')
  const [year, month, day] = date.split('-').map(Number)
  const [hour, minute] = time.split(':').map(Number)
  const [yearDraft, setYearDraft] = useState(String(year))
  useEffect(() => setYearDraft(String(year)), [year])
  const parsedYear = Number(yearDraft)
  const valid = /^\d{1,4}$/.test(yearDraft) && parsedYear >= 1 && parsedYear <= 9999
  const days = calendarDate(year, month + 1, 0).getUTCDate()
  const offset = (calendarDate(year, month, 1).getUTCDay() + 6) % 7
  const scheduled = Date.parse(`${value}:00+08:00`) > Date.now()

  function change(nextYear = year, nextMonth = month, nextDay = day, nextHour = hour, nextMinute = minute) {
    const boundedDay = Math.min(nextDay, calendarDate(nextYear, nextMonth + 1, 0).getUTCDate())
    onChange(`${String(nextYear).padStart(4, '0')}-${pad(nextMonth)}-${pad(boundedDay)}T${pad(nextHour)}:${pad(nextMinute)}`)
  }

  return (
    <fieldset className="seed-time" aria-label={label} disabled={disabled}>
      <legend>展示时间 <span className="seed-time-zone">北京时间</span></legend>
      <div className="seed-time-controls">
        <div className="seed-date-field">
          <span className="seed-field-label">日期</span>
          <details>
            <summary aria-label={`${label} 选择日期`} aria-disabled={disabled}
              onClick={(event) => { if (disabled) event.preventDefault() }}>
              {date}
            </summary>
            <div className="seed-calendar-panel">
              <div className="seed-calendar-header">
                <input type="number" min={1} max={9999} step={1} aria-label={`${label} 年份`}
                  aria-invalid={!valid} value={yearDraft}
                  onChange={(event) => {
                    const text = event.target.value
                    const next = Number(text)
                    const accepted = /^\d{1,4}$/.test(text) && next >= 1 && next <= 9999
                    setYearDraft(text)
                    onDirty()
                    onValidityChange(accepted)
                    if (accepted) change(next)
                  }} />
                <select aria-label={`${label} 月份`} disabled={!valid} value={month}
                  onChange={(event) => change(year, Number(event.target.value))}>
                  {Array.from({ length: 12 }, (_, index) => index + 1).map((value) =>
                    <option key={value} value={value}>{value} 月</option>)}
                </select>
              </div>
              <div className="seed-calendar" role="group" aria-label={`${label} 日期`}>
                {['一', '二', '三', '四', '五', '六', '日'].map((name) => <span key={name}>{name}</span>)}
                {Array.from({ length: offset }, (_, index) => <span key={`blank-${index}`} />)}
                {Array.from({ length: days }, (_, index) => index + 1).map((value) => (
                  <button type="button" key={value} disabled={!valid} aria-pressed={day === value}
                    aria-label={`${label} ${year}年${month}月${value}日`}
                    onClick={() => change(year, month, value)}>{value}</button>
                ))}
              </div>
            </div>
          </details>
        </div>
        <label>小时<select aria-label={`${label} 小时`} disabled={!valid} value={hour}
          onChange={(event) => change(year, month, day, Number(event.target.value))}>
          {Array.from({ length: 24 }, (_, value) => <option key={value} value={value}>{pad(value)}</option>)}
        </select></label>
        <label>分钟<select aria-label={`${label} 分钟`} disabled={!valid} value={minute}
          onChange={(event) => change(year, month, day, hour, Number(event.target.value))}>
          {Array.from({ length: 60 }, (_, value) => <option key={value} value={value}>{pad(value)}</option>)}
        </select></label>
      </div>
      {!valid && <p role="alert" className="seed-field-error">请输入 1～9999 的有效年份。</p>}
      <p className="seed-field-hint">可选择任意日期和时间。提交后，审核通过且到达设定时间，帖子才对用户展示。</p>
      {valid && <output className="seed-field-hint" aria-live="polite">
        {scheduled ? '待展示：到设定时间且审核通过后对用户可见' : '已到展示时间：提交并审核通过后对用户可见'}
      </output>}
    </fieldset>
  )
}
