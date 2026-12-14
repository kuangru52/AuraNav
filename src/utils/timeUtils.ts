const WEEK_DAYS = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六']

const LUNAR_DAYS = [
  '初一', '初二', '初三', '初四', '初五', '初六', '初七', '初八', '初九', '初十',
  '十一', '十二', '十三', '十四', '十五', '十六', '十七', '十八', '十九', '二十',
  '廿一', '廿二', '廿三', '廿四', '廿五', '廿六', '廿七', '廿八', '廿九', '三十',
]

const TIME_FORMAT_OPTIONS: Intl.DateTimeFormatOptions = {
  hour12: false,
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
}

// Intl 对象创建开销较高，而时钟每秒都会取一次，这里做成模块级单例
let lunarFormatter: Intl.DateTimeFormat | null = null
let timeFormatter: Intl.DateTimeFormat | null = null

function getLunarFormatter() {
  if (!lunarFormatter) {
    lunarFormatter = new Intl.DateTimeFormat('zh-CN-u-ca-chinese', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    })
  }
  return lunarFormatter
}

function getTimeFormatter() {
  if (!timeFormatter) {
    timeFormatter = new Intl.DateTimeFormat('zh-CN', TIME_FORMAT_OPTIONS)
  }
  return timeFormatter
}

export function getFormattedDateStrings(date: Date = new Date()) {
  const year = date.getFullYear()
  const month = date.getMonth() + 1
  const day = date.getDate()
  const weekDayStr = WEEK_DAYS[date.getDay()] ?? ''

  let lunarStr = ''
  try {
    const parts = getLunarFormatter().formatToParts(date)
    const lYear = parts.find((p) => p.type === 'year')?.value ?? ''
    const lMonth = parts.find((p) => p.type === 'month')?.value ?? ''
    const lDay = parts.find((p) => p.type === 'day')?.value ?? ''

    // 农历日期若是数字（如 24），转成初一/廿四 这类习惯写法
    const dayNum = parseInt(lDay, 10)
    const lunarDayName = Number.isNaN(dayNum) ? lDay : LUNAR_DAYS[dayNum - 1] ?? lDay

    lunarStr = `${lYear}${lMonth}${lunarDayName}`
  } catch {
    lunarStr = ''
  }

  const clockStr = getTimeFormatter().format(date)
  const dateStr = `${year}年${month}月${day}日 ${weekDayStr}${lunarStr ? ` ${lunarStr}` : ''}`

  return { clockStr, dateStr }
}
