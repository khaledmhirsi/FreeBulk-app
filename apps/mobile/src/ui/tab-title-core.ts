const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** `name` on today; any other day names itself: "Sat 5 Dec". Fixed English names, not the device locale. */
export function tabTitle(name: string, date: string, today: string): string {
  if (date === today) return name
  const [y, m, d] = date.split('-').map(Number)
  return `${DAYS[new Date(y!, m! - 1, d!, 12).getDay()]} ${d} ${MONTHS[m! - 1]}`
}
