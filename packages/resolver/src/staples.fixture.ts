/**
 * Staple foods and the USDA row a person would expect for each — shared by the
 * corpus test and the scoring diagnostic. Not exported from the package.
 *
 * `auto` marks keys specific enough that a picker would be noise. Keys that are
 * genuinely ambiguous in USDA's catalogue (which rice?) may disambiguate, but
 * their top row must still be a sensible default.
 */
export const STAPLES: Array<{ key: string; top: RegExp; auto?: boolean; prep?: string }> = [
  { key: 'apple, raw', top: /^Apples, raw, with skin/, auto: true, prep: 'raw' },
  { key: 'banana, raw', top: /^Bananas, (raw|ripe)/, auto: true, prep: 'raw' },
  { key: 'orange, raw', top: /^Oranges, raw/, auto: true, prep: 'raw' },
  { key: 'strawberries, raw', top: /^Strawberries, raw/, auto: true, prep: 'raw' },
  { key: 'avocado, raw', top: /^Avocados, raw/, prep: 'raw' },
  { key: 'tomato, raw', top: /^Tomatoes, (red, ripe, raw|raw)/, prep: 'raw' },
  { key: 'carrot, raw', top: /^Carrots, (raw|baby, raw)/, prep: 'raw' },
  { key: 'broccoli, raw', top: /^Broccoli, raw/, auto: true, prep: 'raw' },
  { key: 'spinach, raw', top: /^Spinach, (baby|mature|raw)/, prep: 'raw' },
  { key: 'milk, whole', top: /^Milk, whole/, auto: true },
  { key: 'egg, whole, raw', top: /^Egg, whole, raw, fresh/, prep: 'raw' },
  { key: 'egg, whole, boiled', top: /^Egg, whole, cooked, hard-boiled/, auto: true, prep: 'boiled' },
  { key: 'rice, white, cooked', top: /^Rice, white, long-grain, regular, (enriched, )?cooked/, prep: 'cooked' },
  { key: 'chicken breast, grilled', top: /^Chicken, broilers? or fryers, breast, (skinless, boneless, )?meat only, cooked, (grilled|roasted)/, prep: 'grilled' },
  { key: 'chicken breast, roasted', top: /^Chicken, broilers? or fryers, breast, meat only, cooked, roasted/, prep: 'roasted' },
  { key: 'salmon, atlantic, cooked', top: /^Fish, salmon, Atlantic, (farmed|wild), cooked/, prep: 'cooked' },
  { key: 'ground beef, cooked', top: /^Beef, ground/, prep: 'cooked' },
  { key: 'bread, whole wheat', top: /^Bread, whole-wheat/ },
  { key: 'bread, white', top: /^Bread, white/ },
  { key: 'pasta, cooked', top: /^Pasta, (cooked|plain)/, prep: 'cooked' },
  { key: 'oats', top: /^(Oats|Cereals, oats, regular and quick)/ },
  { key: 'olive oil', top: /^(Oil, olive|Olive oil)/, auto: true },
  { key: 'butter, salted', top: /^Butter, salted/, auto: true },
  { key: 'cheese, cheddar', top: /^Cheese, cheddar/, auto: true },
  { key: 'yogurt, plain, whole milk', top: /^Yogurt, plain, whole milk/ },
  { key: 'almonds', top: /^(Nuts, almonds|Almonds)/ },
  { key: 'peanut butter', top: /^Peanut butter, smooth/i },
  { key: 'potato, baked', top: /^Potatoes, baked/, prep: 'baked' },
  { key: 'sweet potato, baked', top: /^Sweet potato, cooked, baked/, prep: 'baked' },
  { key: 'black beans, cooked', top: /^Beans, black, mature seeds, cooked/, prep: 'cooked' },
  { key: 'lentils, cooked', top: /^Lentils, mature seeds, cooked/, prep: 'cooked' },
  { key: 'honey', top: /^Honey/, auto: true },
  { key: 'sugar, granulated', top: /^Sugars?, granulated/, auto: true },
  { key: 'coffee, brewed', top: /^Beverages, coffee, brewed/ },
  { key: 'orange juice', top: /^Orange juice/ },
  { key: 'bacon, cooked', top: /^Pork, cured, bacon, .*cooked/, prep: 'cooked' },
]
