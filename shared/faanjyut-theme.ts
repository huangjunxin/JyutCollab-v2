import categories from './faanjyut-categories.json'

export type ThemeValues = { DI: string; DJ: string; DK: string }

export const themePaths = categories.flatMap(({ value: DI, children }) =>
  children.flatMap(({ value: DJ, children: leaves }) =>
    leaves.map((DK) => ({ DI, DJ, DK })),
  ),
)

export function isValidTheme({ DI, DJ, DK }: ThemeValues) {
  if (!DI) return !DJ && !DK
  const top = categories.find((item) => item.value === DI)
  if (!DJ) return !!top && !DK
  const middle = top?.children.find((item) => item.value === DJ)
  return !!middle && (!DK || middle.children.includes(DK))
}
