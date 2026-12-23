import { useSyncExternalStore } from 'react'
import { usesCompactUnitCards } from '../game/unitCards'

function subscribe(onResize: () => void) {
  window.addEventListener('resize', onResize)
  return () => window.removeEventListener('resize', onResize)
}

export function usePhoneLayout() {
  return useSyncExternalStore(subscribe, () => usesCompactUnitCards(window.innerWidth, window.innerHeight), () => false)
}
