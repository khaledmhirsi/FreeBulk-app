import type { IngredientRow } from '@nutai/core-schema'
import type { DbAdapter } from '@nutai/db-adapter'
import { computeGramBand, PATHWAY_BANDS } from '@nutai/gram-engine'
import { GENERIC_RESTAURANT } from '../../scan/estimates-core'
import { rowTotals } from '@nutai/totals'

/**
 * Fast meals: no-cook or under-five-minute assemblies for someone who lifts and
 * does not cook, plus what to order when eating out and what to pick up at a
 * convenience store or petrol station.
 *
 * THIS FILE CONTAINS NO NUTRITION NUMBERS. A meal is a list of foods and gram
 * weights; every calorie and macro is computed at runtime from the bundled
 * corpus's per-100 g rows (see `resolveFastMeals`). Foods are keyed by USDA FDC
 * id (`foods.source_id`), not by the corpus row id: row ids are positional and
 * move when the corpus is rebuilt, FDC ids do not.
 *
 * Pure TypeScript, no React Native imports: tested under Node against the real
 * corpus in fast-meals.test.ts.
 */

export type FastMealTag =
  | 'no-cook'
  | '5-min'
  | 'high-calorie'
  | 'lean'
  | 'portable'
  | 'budget'
  | 'vegetarian'
  /** A side or snack: allowed to carry less than 20 g protein. */
  | 'snack'
  /** A generic restaurant or fast-food order, from USDA's own "Fast foods" and "Restaurant" rows. Logged with a wider band. */
  | 'eating-out'
  /** One item or a pair sold at any convenience store or petrol station. */
  | 'grab-and-go'

/** Where a meal comes from: the first choice on the Fast Meals screen. Every meal has exactly one. */
export type FastMealPlace = 'home' | 'eating-out' | 'grab-and-go'

export function placeOf(tags: readonly FastMealTag[]): FastMealPlace {
  return tags.includes('eating-out') ? 'eating-out' : tags.includes('grab-and-go') ? 'grab-and-go' : 'home'
}

export interface FastMealItem {
  /** USDA FoodData Central id, `foods.source_id` in the corpus. */
  fdcId: string
  /** Short everyday name. The detail screen also shows the corpus's own name. */
  label: string
  grams: number
}

export interface FastMeal {
  id: string
  name: string
  /** Rough hands-on minutes. 0 when someone else makes it (eating out). */
  prepMinutes: number
  /** `lean` and `high-calorie` are never written here: they are derived from the computed macros. */
  tags: ReadonlyArray<Exclude<FastMealTag, 'lean' | 'high-calorie'>>
  items: ReadonlyArray<FastMealItem>
}

const food = (fdcId: string, label: string) => (grams: number): FastMealItem => ({ fdcId, label, grams })

const F = {
  yogurt: food('330137', 'Greek yogurt, nonfat'),
  cottage: food('328841', 'Cottage cheese, 2%'),
  oats: food('173904', 'Oats, dry'),
  granola: food('171646', 'Granola'),
  banana: food('173944', 'Banana'),
  blueberries: food('171711', 'Blueberries'),
  apple: food('171688', 'Apple'),
  pineapple: food('169124', 'Pineapple'),
  whey: food('173180', 'Whey protein powder'),
  milk: food('171265', 'Whole milk'),
  skimMilk: food('171269', 'Nonfat milk'),
  chocolateMilk: food('170881', 'Chocolate milk, lowfat'),
  peanutButter: food('324860', 'Peanut butter'),
  eggBoiled: food('173424', 'Egg, hard-boiled'),
  eggScrambled: food('172187', 'Egg, scrambled'),
  eggWhite: food('172183', 'Egg white'),
  bread: food('172688', 'Whole-wheat bread'),
  bagel: food('174899', 'Bagel'),
  tortilla: food('175037', 'Flour tortilla'),
  pita: food('174916', 'Pita, whole-wheat'),
  rice: food('168878', 'White rice, cooked'),
  quinoa: food('168917', 'Quinoa, cooked'),
  potato: food('170111', 'Baked potato'),
  tuna: food('334194', 'Tuna, canned in water'),
  salmon: food('175175', 'Salmon, canned'),
  smokedSalmon: food('173687', 'Smoked salmon'),
  sardines: food('175139', 'Sardines, canned in oil'),
  shrimp: food('175180', 'Shrimp, cooked'),
  chicken: food('171445', 'Rotisserie chicken breast'),
  turkey: food('174572', 'Turkey breast, deli'),
  ham: food('173863', 'Ham, deli'),
  roastBeef: food('174570', 'Roast beef, deli'),
  jerky: food('167536', 'Beef jerky'),
  chili: food('175207', 'Chili with beans, canned'),
  tofu: food('172475', 'Tofu, firm'),
  edamame: food('168411', 'Edamame'),
  blackBeans: food('175188', 'Black beans, canned'),
  chickpeas: food('173800', 'Chickpeas, canned'),
  lentils: food('175254', 'Lentils, cooked'),
  hummus: food('174289', 'Hummus'),
  mozzarella: food('170847', 'Mozzarella, part skim'),
  cheddar: food('328637', 'Cheddar cheese'),
  creamCheese: food('173418', 'Cream cheese'),
  almonds: food('170567', 'Almonds'),
  trailMix: food('167561', 'Trail mix'),
  oliveOil: food('171413', 'Olive oil'),
  mayo: food('173594', 'Mayonnaise, light'),
  avocado: food('171705', 'Avocado'),
  salsa: food('174524', 'Salsa'),
  spinach: food('168462', 'Spinach'),
  peanuts: food('174262', 'Peanuts, dry-roasted'),

  // Eating out. Only USDA's generic "Fast foods" / "Restaurant" rows and plain
  // foods: no chain's own row, so no brand name is implied.
  grilledChickenSandwich: food('170368', 'Grilled chicken sandwich'),
  grilledChickenClub: food('170752', 'Grilled chicken club sandwich'),
  grilledChickenWrap: food('170786', 'Grilled chicken wrap'),
  doubleCheeseburger: food('173319', 'Double cheeseburger'),
  doubleHamburger: food('172080', 'Double hamburger, large'),
  subRoastBeef: food('170298', 'Roast beef sub'),
  subChicken: food('170309', 'Roasted chicken sub'),
  subTuna: food('170299', 'Tuna sub'),
  burritoBeanBeef: food('173277', 'Bean and beef burrito'),
  chickenTaco: food('170764', 'Soft chicken taco'),
  chickenQuesadilla: food('170765', 'Chicken quesadilla'),
  friedChickenBreast: food('170356', 'Fried chicken breast, skin and breading off'),
  mashedPotato: food('170699', 'Mashed potato'),
  coleslaw: food('170300', 'Coleslaw'),
  pizzaMeatVeg: food('172055', 'Pizza, meat and vegetable topping'),
  muffinEggBacon: food('172033', 'Egg, cheese and Canadian bacon muffin'),
  bagelSteakEgg: food('173323', 'Steak, egg and cheese bagel'),
  rotisserieBreast: food('171518', 'Rotisserie chicken breast'),
  grilledChicken: food('171534', 'Grilled chicken breast'),
  spanishRice: food('167665', 'Spanish rice'),
  refriedBeans: food('167666', 'Refried beans'),
  chineseChickenVeg: food('167678', 'Chicken and vegetables, Chinese'),
  chineseBeefVeg: food('168072', 'Beef and vegetables, Chinese'),
  friedRice: food('167668', 'Fried rice'),
  sirloin: food('169016', 'Sirloin steak'),
  chiliRestaurant: food('169028', 'Chili with meat and beans'),
  chickenParmesan: food('168062', 'Chicken parmesan'),
  riceBlackBeans: food('168064', 'Rice and black beans'),
  falafel: food('172455', 'Falafel'),
}

export const FAST_MEALS: ReadonlyArray<FastMeal> = [
  // Bowls and breakfasts
  { id: 'yogurt-oats-banana', name: 'Greek yogurt, oats and banana', prepMinutes: 2, tags: ['no-cook', 'budget', 'vegetarian'], items: [F.yogurt(300), F.oats(40), F.banana(120)] },
  { id: 'yogurt-granola-berries', name: 'Greek yogurt, granola and berries', prepMinutes: 2, tags: ['no-cook', 'vegetarian'], items: [F.yogurt(300), F.granola(40), F.blueberries(80)] },
  { id: 'yogurt-almonds', name: 'Greek yogurt cup and almonds', prepMinutes: 1, tags: ['grab-and-go', 'no-cook', 'portable', 'vegetarian'], items: [F.yogurt(170), F.almonds(28)] },
  { id: 'cottage-pineapple', name: 'Cottage cheese and pineapple', prepMinutes: 1, tags: ['no-cook', 'budget', 'vegetarian'], items: [F.cottage(250), F.pineapple(150)] },
  { id: 'cottage-toast', name: 'Cottage cheese on toast', prepMinutes: 3, tags: ['5-min', 'budget', 'vegetarian'], items: [F.cottage(200), F.bread(60)] },
  { id: 'eggs-cottage', name: 'Boiled eggs and cottage cheese', prepMinutes: 1, tags: ['no-cook', 'budget', 'vegetarian'], items: [F.eggBoiled(100), F.cottage(150)] },
  { id: 'protein-oats', name: 'Microwave protein oats', prepMinutes: 4, tags: ['5-min', 'budget', 'vegetarian'], items: [F.oats(60), F.whey(30), F.skimMilk(250), F.banana(100)] },
  { id: 'eggs-toast', name: 'Scrambled eggs on toast', prepMinutes: 5, tags: ['5-min', 'budget', 'vegetarian'], items: [F.eggScrambled(180), F.bread(60)] },
  { id: 'boiled-eggs-apple', name: 'Boiled eggs and an apple', prepMinutes: 1, tags: ['no-cook', 'portable', 'budget', 'vegetarian'], items: [F.eggBoiled(200), F.apple(180)] },
  { id: 'egg-white-wrap', name: 'Egg white and cheese wrap', prepMinutes: 5, tags: ['5-min', 'vegetarian'], items: [F.eggWhite(200), F.mozzarella(30), F.tortilla(60)] },
  { id: 'salmon-bagel', name: 'Smoked salmon bagel', prepMinutes: 3, tags: ['no-cook', 'portable'], items: [F.bagel(100), F.smokedSalmon(80), F.creamCheese(30)] },

  // Shakes
  { id: 'whey-milk-pb', name: 'Whey shake with milk and peanut butter', prepMinutes: 2, tags: ['no-cook', 'portable', 'vegetarian'], items: [F.whey(30), F.milk(350), F.peanutButter(16)] },
  { id: 'lean-whey-shake', name: 'Whey shake with nonfat milk', prepMinutes: 1, tags: ['no-cook', 'portable', 'vegetarian'], items: [F.whey(35), F.skimMilk(300)] },
  { id: 'gainer-shake', name: 'Hard-gainer shake', prepMinutes: 3, tags: ['no-cook', 'vegetarian'], items: [F.whey(40), F.milk(500), F.oats(80), F.peanutButter(32), F.banana(120)] },
  { id: 'chocolate-gainer-shake', name: 'Chocolate milk gainer shake', prepMinutes: 3, tags: ['no-cook', 'vegetarian'], items: [F.chocolateMilk(500), F.whey(30), F.peanutButter(32), F.banana(120)] },
  { id: 'chocolate-milk-banana', name: 'Chocolate milk and a banana', prepMinutes: 1, tags: ['grab-and-go', 'no-cook', 'portable', 'budget', 'vegetarian', 'snack'], items: [F.chocolateMilk(500), F.banana(120)] },

  // Fish, chicken and rice
  { id: 'tuna-rice', name: 'Tuna and ready rice', prepMinutes: 3, tags: ['5-min', 'budget'], items: [F.tuna(107), F.rice(250), F.oliveOil(10)] },
  { id: 'tuna-sandwich', name: 'Tuna sandwich', prepMinutes: 3, tags: ['no-cook', 'portable', 'budget'], items: [F.tuna(107), F.mayo(15), F.bread(60)] },
  { id: 'tuna-beans', name: 'Tuna and black beans', prepMinutes: 2, tags: ['no-cook', 'budget'], items: [F.tuna(107), F.blackBeans(130), F.salsa(50), F.oliveOil(10)] },
  { id: 'chicken-rice-oil', name: 'Rotisserie chicken, rice and olive oil', prepMinutes: 3, tags: ['5-min'], items: [F.chicken(150), F.rice(250), F.oliveOil(14)] },
  { id: 'big-chicken-rice', name: 'Big chicken, rice and avocado bowl', prepMinutes: 4, tags: ['5-min'], items: [F.chicken(220), F.rice(400), F.avocado(70), F.oliveOil(20)] },
  { id: 'chicken-wrap', name: 'Rotisserie chicken wrap', prepMinutes: 3, tags: ['no-cook', 'portable'], items: [F.chicken(120), F.tortilla(60), F.hummus(30), F.spinach(30)] },
  { id: 'chicken-salsa-beans', name: 'Chicken, beans and salsa bowl', prepMinutes: 2, tags: ['no-cook'], items: [F.chicken(180), F.blackBeans(100), F.salsa(80)] },
  { id: 'chicken-edamame', name: 'Chicken and edamame', prepMinutes: 3, tags: ['5-min'], items: [F.chicken(100), F.edamame(100)] },
  { id: 'salmon-rice', name: 'Canned salmon and rice', prepMinutes: 3, tags: ['5-min', 'budget'], items: [F.salmon(120), F.rice(250), F.oliveOil(5)] },
  { id: 'sardines-toast', name: 'Sardines on toast', prepMinutes: 3, tags: ['5-min', 'budget'], items: [F.sardines(90), F.bread(60)] },
  { id: 'shrimp-rice', name: 'Shrimp and rice', prepMinutes: 4, tags: ['5-min'], items: [F.shrimp(150), F.rice(250), F.oliveOil(10)] },
  { id: 'canned-chili', name: 'Canned chili with beans', prepMinutes: 3, tags: ['5-min', 'budget'], items: [F.chili(425)] },

  // Deli and sandwiches
  { id: 'turkey-wrap', name: 'Deli turkey wrap', prepMinutes: 3, tags: ['no-cook', 'portable'], items: [F.turkey(120), F.tortilla(60), F.cheddar(20), F.spinach(30)] },
  { id: 'turkey-cheese-rollups', name: 'Turkey and cheese roll-ups', prepMinutes: 2, tags: ['no-cook', 'portable'], items: [F.turkey(120), F.mozzarella(30)] },
  { id: 'ham-cheese-sandwich', name: 'Ham and cheese sandwich', prepMinutes: 3, tags: ['no-cook', 'portable', 'budget'], items: [F.ham(90), F.cheddar(30), F.bread(60)] },
  { id: 'roast-beef-pita', name: 'Roast beef pita', prepMinutes: 3, tags: ['no-cook', 'portable'], items: [F.roastBeef(110), F.pita(64), F.hummus(30)] },
  { id: 'pb-banana-sandwich-milk', name: 'Peanut butter banana sandwich and milk', prepMinutes: 3, tags: ['no-cook', 'budget', 'vegetarian'], items: [F.bread(60), F.peanutButter(40), F.banana(120), F.milk(350)] },
  { id: 'bagel-pb-milk', name: 'Bagel with peanut butter and milk', prepMinutes: 3, tags: ['no-cook', 'budget', 'vegetarian'], items: [F.bagel(100), F.peanutButter(40), F.milk(350)] },

  // Plant-based
  { id: 'tofu-rice', name: 'Tofu and rice', prepMinutes: 4, tags: ['5-min', 'budget', 'vegetarian'], items: [F.tofu(200), F.rice(250)] },
  { id: 'beans-rice', name: 'Beans and rice', prepMinutes: 4, tags: ['5-min', 'budget', 'vegetarian'], items: [F.blackBeans(300), F.rice(250), F.salsa(60)] },
  { id: 'lentils-rice', name: 'Ready lentils and rice', prepMinutes: 4, tags: ['5-min', 'budget', 'vegetarian'], items: [F.lentils(250), F.rice(200)] },
  { id: 'edamame-rice', name: 'Edamame and rice', prepMinutes: 4, tags: ['5-min', 'vegetarian'], items: [F.edamame(200), F.rice(200)] },
  { id: 'chickpea-quinoa', name: 'Chickpea and quinoa bowl', prepMinutes: 3, tags: ['5-min', 'vegetarian'], items: [F.chickpeas(200), F.quinoa(200), F.oliveOil(10)] },
  { id: 'hummus-pita-eggs', name: 'Hummus, pita and boiled eggs', prepMinutes: 2, tags: ['no-cook', 'vegetarian'], items: [F.hummus(80), F.pita(64), F.eggBoiled(100)] },
  { id: 'potato-cottage', name: 'Microwave potato with cottage cheese', prepMinutes: 5, tags: ['5-min', 'budget', 'vegetarian'], items: [F.potato(300), F.cottage(200)] },

  // Grab and go
  { id: 'jerky-apple', name: 'Beef jerky and an apple', prepMinutes: 1, tags: ['grab-and-go', 'no-cook', 'portable'], items: [F.jerky(70), F.apple(180)] },
  { id: 'cheese-almonds-apple', name: 'String cheese, almonds and an apple', prepMinutes: 1, tags: ['no-cook', 'portable', 'vegetarian', 'snack'], items: [F.mozzarella(56), F.almonds(28), F.apple(180)] },
  { id: 'trail-mix-milk', name: 'Trail mix and milk', prepMinutes: 1, tags: ['grab-and-go', 'no-cook', 'portable', 'vegetarian', 'snack'], items: [F.trailMix(60), F.milk(300)] },
  { id: 'go-jerky-milk', name: 'Beef jerky and a pint of milk', prepMinutes: 1, tags: ['grab-and-go', 'no-cook', 'portable'], items: [F.jerky(56), F.milk(488)] },
  { id: 'go-jerky-cheese', name: 'Beef jerky and string cheese', prepMinutes: 1, tags: ['grab-and-go', 'no-cook', 'portable'], items: [F.jerky(28), F.mozzarella(56)] },
  { id: 'go-eggs-milk', name: 'Two boiled eggs and a pint of milk', prepMinutes: 1, tags: ['grab-and-go', 'no-cook', 'portable', 'budget', 'vegetarian'], items: [F.eggBoiled(100), F.milk(488)] },
  { id: 'go-tuna-banana', name: 'Can of tuna and a banana', prepMinutes: 1, tags: ['grab-and-go', 'no-cook', 'portable', 'budget'], items: [F.tuna(107), F.banana(118)] },
  { id: 'go-yogurt-peanuts', name: 'Greek yogurt cup and peanuts', prepMinutes: 1, tags: ['grab-and-go', 'no-cook', 'portable', 'vegetarian'], items: [F.yogurt(156), F.peanuts(28)] },
  { id: 'go-peanuts-milk', name: 'Peanuts and a pint of milk', prepMinutes: 1, tags: ['grab-and-go', 'no-cook', 'portable', 'budget', 'vegetarian'], items: [F.peanuts(56), F.milk(488)] },
  { id: 'go-chocolate-milk-peanuts', name: 'Chocolate milk and peanuts', prepMinutes: 1, tags: ['grab-and-go', 'no-cook', 'portable', 'vegetarian'], items: [F.chocolateMilk(500), F.peanuts(28)] },
  { id: 'go-cottage-banana', name: 'Cottage cheese tub and a banana', prepMinutes: 1, tags: ['grab-and-go', 'no-cook', 'portable', 'vegetarian'], items: [F.cottage(220), F.banana(118)] },
  { id: 'go-eggs-banana', name: 'Two boiled eggs and a banana', prepMinutes: 1, tags: ['grab-and-go', 'no-cook', 'portable', 'budget', 'vegetarian', 'snack'], items: [F.eggBoiled(100), F.banana(118)] },
  { id: 'go-milk-banana', name: 'Pint of milk and a banana', prepMinutes: 1, tags: ['grab-and-go', 'no-cook', 'portable', 'budget', 'vegetarian', 'snack'], items: [F.milk(488), F.banana(118)] },

  // Eating out: generic orders, weights from the corpus's own portion table
  // (one sandwich, one 6-inch sub, one order, 3 oz of chicken) where it has one.
  { id: 'out-grilled-chicken-sandwich', name: 'Grilled chicken sandwich', prepMinutes: 0, tags: ['eating-out'], items: [F.grilledChickenSandwich(230)] },
  { id: 'out-grilled-chicken-club', name: 'Grilled chicken club sandwich', prepMinutes: 0, tags: ['eating-out'], items: [F.grilledChickenClub(268)] },
  { id: 'out-grilled-chicken-wraps', name: 'Two grilled chicken wraps', prepMinutes: 0, tags: ['eating-out'], items: [F.grilledChickenWrap(246)] },
  { id: 'out-double-cheeseburger', name: 'Double cheeseburger, no fries', prepMinutes: 0, tags: ['eating-out'], items: [F.doubleCheeseburger(155)] },
  { id: 'out-double-hamburger', name: 'Large double hamburger, no fries', prepMinutes: 0, tags: ['eating-out'], items: [F.doubleHamburger(374)] },
  { id: 'out-sub-roast-beef', name: 'Roast beef sub, 6-inch', prepMinutes: 0, tags: ['eating-out'], items: [F.subRoastBeef(190)] },
  { id: 'out-sub-chicken', name: 'Roasted chicken sub, 6-inch', prepMinutes: 0, tags: ['eating-out'], items: [F.subChicken(198)] },
  { id: 'out-sub-tuna', name: 'Tuna sub, 6-inch', prepMinutes: 0, tags: ['eating-out'], items: [F.subTuna(237)] },
  { id: 'out-burrito', name: 'Bean and beef burrito', prepMinutes: 0, tags: ['eating-out'], items: [F.burritoBeanBeef(241)] },
  { id: 'out-burrito-bowl', name: 'Chicken burrito bowl', prepMinutes: 0, tags: ['eating-out'], items: [F.grilledChicken(128), F.spanishRice(116), F.refriedBeans(74), F.salsa(36)] },
  { id: 'out-chicken-tacos', name: 'Three soft chicken tacos', prepMinutes: 0, tags: ['eating-out'], items: [F.chickenTaco(294)] },
  { id: 'out-chicken-quesadilla', name: 'Chicken quesadilla', prepMinutes: 0, tags: ['eating-out'], items: [F.chickenQuesadilla(180)] },
  { id: 'out-rotisserie-sides', name: 'Rotisserie chicken, mashed potato and coleslaw', prepMinutes: 0, tags: ['eating-out'], items: [F.rotisserieBreast(170), F.mashedPotato(242), F.coleslaw(116)] },
  { id: 'out-fried-chicken-skin-off', name: 'Fried chicken breasts, skin and breading off, and mashed potato', prepMinutes: 0, tags: ['eating-out'], items: [F.friedChickenBreast(214), F.mashedPotato(242)] },
  { id: 'out-pizza', name: 'Two slices of meat and vegetable pizza', prepMinutes: 0, tags: ['eating-out'], items: [F.pizzaMeatVeg(272)] },
  { id: 'out-breakfast-muffins', name: 'Two egg, cheese and Canadian bacon muffins', prepMinutes: 0, tags: ['eating-out'], items: [F.muffinEggBacon(252)] },
  { id: 'out-steak-egg-bagel', name: 'Steak, egg and cheese bagel', prepMinutes: 0, tags: ['eating-out'], items: [F.bagelSteakEgg(254)] },
  { id: 'out-chinese-chicken-rice', name: 'Chinese chicken and vegetables with fried rice', prepMinutes: 0, tags: ['eating-out'], items: [F.chineseChickenVeg(347), F.friedRice(137)] },
  { id: 'out-chinese-beef', name: 'Chinese beef and vegetables', prepMinutes: 0, tags: ['eating-out'], items: [F.chineseBeefVeg(574)] },
  { id: 'out-steak-potato', name: 'Sirloin steak and baked potato', prepMinutes: 0, tags: ['eating-out'], items: [F.sirloin(166), F.potato(173)] },
  { id: 'out-chili', name: 'Chili with meat and beans', prepMinutes: 0, tags: ['eating-out'], items: [F.chiliRestaurant(272)] },
  { id: 'out-chicken-parmesan', name: 'Chicken parmesan, no pasta', prepMinutes: 0, tags: ['eating-out'], items: [F.chickenParmesan(301)] },
  { id: 'out-rice-beans', name: 'Rice and black beans', prepMinutes: 0, tags: ['eating-out', 'vegetarian'], items: [F.riceBlackBeans(461)] },
  { id: 'out-falafel-plate', name: 'Falafel, hummus and pita', prepMinutes: 0, tags: ['eating-out', 'vegetarian'], items: [F.falafel(102), F.hummus(60), F.pita(64)] },
]

/** Thresholds for the two derived tags. They classify computed macros; they are not nutrition data. */
const HIGH_CALORIE_KCAL = 700
const LEAN_MAX_KCAL = 450
const LEAN_MIN_PROTEIN_KCAL_SHARE = 0.35

/** A preset portion nobody weighed: the same traced band as any other standard-portion row. */
export const HOME_BAND_HALF_PCT = PATHWAY_BANDS.fndds_standard_portion.halfPct
/**
 * Eating out is wider, and not by a number typed here: the portion is still
 * unweighed AND the dish is someone else's recipe, so it takes the engine's
 * mixed-dish widening on top (composed in quadrature by computeGramBand).
 */
export const EATING_OUT_BAND_HALF_PCT = computeGramBand({ pathway: 'fndds_standard_portion', isMixedDish: true }).halfPct

/** USDA's own generic restaurant rows. A meal with any other row was assembled from plain foods. */
const GENERIC_RESTAURANT_ROW = /^(Fast foods?|Restaurant),/i

/** Which eating-out copy is true for this meal: USDA's generic order, or assembled from plain USDA foods. */
export function eatingOutSource(meal: Pick<ResolvedFastMeal, 'sourceNames'>): 'generic' | 'assembled' {
  return meal.sourceNames.every((n) => GENERIC_RESTAURANT_ROW.test(n)) ? 'generic' : 'assembled'
}

export interface FastMealMacros {
  kcal: number
  protein_g: number
  carbs_g: number
  fat_g: number
}

export interface ResolvedFastMeal {
  id: string
  name: string
  prepMinutes: number
  place: FastMealPlace
  /** Static tags plus the derived `lean` / `high-calorie`. */
  tags: FastMealTag[]
  /** One loggable row per ingredient, carrying the corpus's per-100 g snapshot. */
  rows: IngredientRow[]
  /** The corpus's own name for each row, same order as `rows`. */
  sourceNames: string[]
  macros: FastMealMacros
}

interface FoodRow {
  id: number
  source_id: string
  name: string
  energy_kcal: number
  protein_g: number | null
  fat_g: number | null
  carb_g: number | null
  fiber_g: number | null
  sugar_g: number | null
  sodium_mg: number | null
}

export function sumMacros(rows: readonly IngredientRow[]): FastMealMacros {
  const m = { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 }
  for (const row of rows) {
    const t = rowTotals(row)
    m.kcal += t.kcal
    m.protein_g += t.protein_g
    m.carbs_g += t.carbs_g
    m.fat_g += t.fat_g
  }
  return m
}

/**
 * Resolve the library against the corpus. A meal with any ingredient missing
 * from this corpus build is dropped whole rather than shown with a hole in its
 * numbers; `missing` lists what was not found (the test asserts it is empty).
 */
export async function resolveFastMeals(
  nutritionDb: DbAdapter,
  meals: ReadonlyArray<FastMeal> = FAST_MEALS,
): Promise<{ meals: ResolvedFastMeal[]; missing: string[] }> {
  const ids = [...new Set(meals.flatMap((m) => m.items.map((i) => i.fdcId)))]
  const found = await nutritionDb.all<FoodRow>(
    `SELECT id, source_id, name, energy_kcal, protein_g, fat_g, carb_g, fiber_g, sugar_g, sodium_mg
     FROM foods WHERE source_id IN (${ids.map(() => '?').join(',')})`,
    ids,
  )
  const byFdc = new Map(found.map((f) => [f.source_id, f]))
  const missing = ids.filter((id) => !byFdc.has(id))

  const resolved: ResolvedFastMeal[] = []
  for (const meal of meals) {
    if (meal.items.some((i) => !byFdc.has(i.fdcId))) continue
    const place = placeOf(meal.tags)
    const bandHalfPct = place === 'eating-out' ? EATING_OUT_BAND_HALF_PCT : HOME_BAND_HALF_PCT
    const rows = meal.items.map((item, n): IngredientRow => {
      const f = byFdc.get(item.fdcId)!
      return {
        id: `${meal.id}-${n}`,
        displayName: item.label,
        sourceFoodId: String(f.id),
        grams: item.grams,
        nutrientSnapshot: {
          kcal: f.energy_kcal,
          protein_g: f.protein_g ?? 0,
          fat_g: f.fat_g ?? 0,
          carbs_g: f.carb_g ?? 0,
          // null stays null: "not reported" is never turned into a zero.
          fiber_g: f.fiber_g,
          sugar_g: f.sugar_g,
          sodium_mg: f.sodium_mg,
        },
        origin: 'db_search',
        gramPathway: 'fndds_standard_portion',
        bandHalfPct,
        // Not `isEstimate`: that flag means "no database match", and every row here has one.
        isEstimate: false,
        // The recipe is USDA's generic order, so the row stays an estimate even once its grams are typed.
        assumptions: place === 'eating-out' ? [{ type: GENERIC_RESTAURANT, userConfirmed: false }] : [],
      }
    })
    const macros = sumMacros(rows)
    const tags: FastMealTag[] = [...meal.tags]
    if (macros.kcal >= HIGH_CALORIE_KCAL) tags.push('high-calorie')
    if (macros.kcal <= LEAN_MAX_KCAL && macros.protein_g * 4 >= macros.kcal * LEAN_MIN_PROTEIN_KCAL_SHARE) tags.push('lean')
    resolved.push({
      id: meal.id,
      name: meal.name,
      prepMinutes: meal.prepMinutes,
      place,
      tags,
      rows,
      sourceNames: meal.items.map((i) => byFdc.get(i.fdcId)!.name),
      macros,
    })
  }
  return { meals: resolved, missing }
}
