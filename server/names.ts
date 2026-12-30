// Two names that look the same are one name: nobody can pass for somebody else with a letter of another
// alphabet. Only for telling names apart, never for showing one.

/** Letters that look like another one, first the capitals and digits, whose small letter does not. */
const pairs = (...lists: [string, string][]) =>
  new Map(lists.flatMap(([from, to]) => [...from].map((c, i) => [c, [...to][i]] as const)))
const CAPITALS = pairs(
  ['I10', 'llo'],
  ['АВЕЅІЈКМНОРСТУХԌ', 'ABESlJKMHOPCTYXG'],
  ['ΑΒΕΖΗΙΚΜΝΟΡΤΥΧ', 'ABEZHlKMNOPTYX'],
  ['ӀՕՍ', 'lOU'],
)
const SMALL = pairs(
  ['аеорсухіјѕһԁԛԝвкмт', 'aeopcyxijshdqwbkmt'],
  ['αορνικτυχ', 'aopviktux'],
  ['ıɑɡɩӏօսհոզ', 'iagilouhnq'],
  ['ーロエカニハタト', '一口工力二八夕卜'],
)
const swap = (s: string, map: Map<string, string>) => [...s].map((c) => map.get(c) ?? c).join('')
/** Without accents, where a letter has the same shape below them. The marks of kana make other letters. */
const bare = (s: string) =>
  s
    .normalize('NFD')
    .replace(/([\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}])\p{M}+/gu, '$1')
    .normalize('NFC')
const shape = (name: string) => swap(swap(name, CAPITALS).toLowerCase(), SMALL)
/** Whether two names can be taken for each other. A capital I is an i in one of them, and may pass for an l. */
export function alike(a: string, b: string) {
  const [one, two] = [a, b].map((name) => bare(name.normalize('NFKC')))
  return shape(one) === shape(two) || shape(one.toLowerCase()) === shape(two.toLowerCase())
}
/** Whether it can be a public name. Those are in addresses, too. */
export const fits = (name: string, [min, max]: readonly [number, number]) =>
  /^[\p{L}\p{N}_-]+$/u.test(name) && [...name].length >= min && [...name].length <= max
