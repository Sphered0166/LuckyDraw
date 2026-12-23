/**
 * 抽獎資格與名額的共用規則（與 src/lib/zones.ts、src/store/useStore.ts 一致）。
 * 接力抽獎（relay.js）與遙控裝置的寫入檢查（remote-scope.js）都用這一份，避免兩邊算法不同。
 */

const zonesOf = (person) => (Array.isArray(person.zones) ? person.zones : [])

export const inZone = (person, zone) => (zone === '' ? zonesOf(person).length === 0 : zonesOf(person).includes(zone))

export const canTake = (person, prize) => !prize.zones?.length || prize.zones.some((zone) => inZone(person, zone))

/** 每人最多可中獎幾次 */
export const winLimit = (data) => Math.max(1, Number(data.settings.draw?.maxWinsPerPerson) || 1)

/** 選定獎項中還沒抽出的獎品，left 為剩餘份數 */
export function giftPool(data, prizeIds) {
  const used = new Map()
  const count = (key) => used.set(key, (used.get(key) ?? 0) + 1)
  for (const r of data.records) {
    count(r.prizeId)
    if (r.giftId) count(`${r.prizeId}/${r.giftId}`)
  }
  return data.prizes
    .filter((prize) => prizeIds.includes(prize.id))
    .flatMap((prize) => {
      if (prize.giftItems?.length) {
        return prize.giftItems.map((item) => ({
          prize,
          gift: item.name,
          giftId: item.id,
          left: item.qty - (used.get(`${prize.id}/${item.id}`) ?? 0),
        }))
      }
      const total = Math.max(1, Math.floor(prize.total) || 1)
      const limit = Number.isFinite(prize.maxDraw) ? Math.min(total, Math.floor(prize.maxDraw)) : total
      return [{ prize, gift: prize.gift, left: limit - (used.get(prize.id) ?? 0) }]
    })
    .filter((g) => g.left > 0)
}
