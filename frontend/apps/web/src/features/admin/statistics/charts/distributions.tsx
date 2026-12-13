import type { StatisticsReport } from '../api'
import { shanghai } from '../metrics'
import { ChartCard } from './chart-card'
import { categoryModel } from './chart-model'

export function RegistrationDistribution({ report: r }: { report: StatisticsReport }) {
  const names: Record<string, string> = {
    known_school: '已知学校',
    unassigned: '未归属学校',
    unknown: '学校归属数据缺失',
  }
  return (
    <ChartCard
      model={categoryModel(
        '本期注册归属分布',
        Object.entries(r.registration_groups).map(([key, value]) => ({
          id: key,
          name: names[key] ?? key,
          value,
        })),
        '人',
        `按注册时记录的学校归属统计；未绑定学校计入“未归属学校”，归属数据缺失单独列出，不分摊到学校。${!r.coverage.registration ? '注册数据存在缺口或时间异常，仅展示有效记录。' : ''}数据截至 ${shanghai(r.as_of)}。`,
      )}
    />
  )
}
