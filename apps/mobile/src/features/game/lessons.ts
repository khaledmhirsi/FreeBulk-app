/**
 * Bite-size lessons for lifters. Pure data, no React Native imports.
 *
 * Every lesson cites a URL that appears in `research_notes/` (two when one card's
 * figure comes from a different paper; lessons.test.ts checks them against the
 * files), and says no more than the note supports.
 * Lines marked INFERENCE are the research note's own reasoning from the source,
 * not a figure the source states.
 * A lesson's `note` is house safety advice, not a cited finding: the reader shows
 * it on the last step, apart from the cards and the source.
 *
 * Left out on purpose, because the notes hold no source for them: fibre, and
 * sleep duration. No lesson quotes a food's protein or calories: those numbers
 * come only from the bundled food database.
 */

export interface Lesson {
  id: string
  title: string
  /** 3 to 5 short cards of plain text. */
  cards: string[]
  /** One thing to do today. */
  action: string
  source: { label: string; url: string }
  /** A second source, when one card's figure comes from a different paper than the rest. */
  extraSource?: { label: string; url: string }
  /** House safety advice, not from the source: shown on the last step, never as a card. */
  note?: string
  /** Safety lessons are open from day one, never locked behind active days. */
  alwaysOpen?: true
}

const MORTON = { label: 'Morton et al. 2018, meta-analysis of 49 trials', url: 'https://pubmed.ncbi.nlm.nih.gov/28698222/' }
const ISSN_PROTEIN = { label: 'ISSN position stand on protein, 2017', url: 'https://pubmed.ncbi.nlm.nih.gov/28642676/' }
const IRAKI = { label: 'Iraki et al. 2019, off-season nutrition review', url: 'https://pubmed.ncbi.nlm.nih.gov/31247944/' }
const HELMS = { label: 'Helms et al. 2014, contest-prep nutrition review', url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC4033492' }
const MACROFACTOR = {
  label: 'MacroFactor: Algorithms and Core Philosophy (a similar approach, described by its authors)',
  url: 'https://macrofactor.com/macrofactors-algorithms-and-core-philosophy/',
}

export const LESSONS: readonly Lesson[] = [
  {
    id: 'protein-per-day',
    title: 'How much protein a day',
    cards: [
      'A pooled analysis of 49 training studies found that muscle gain from extra protein levelled off at about 1.6 g per kg of body weight a day.',
      'The estimate has a range around it that reaches about 2.2 g per kg. That is where the common upper figure comes from.',
      'So 1.6 is enough for most lifters and anything up to 2.2 is a margin. Past that, no extra muscle is expected.',
      'Your protein target in FreeBulk is set from your body weight. It is the first number to reach each day.',
    ],
    action: 'Check today’s protein target on Home, then log your next meal.',
    source: MORTON,
  },
  {
    id: 'protein-per-meal',
    title: 'Protein per meal',
    cards: [
      'A simple pattern from the research: about 0.4 g of protein per kg of body weight at each of four meals.',
      'For one sitting, the ISSN position stand gives 20 to 40 g of good-quality protein as a dose.',
      'Four meals is a convenient way to reach the daily total. The total still matters more than the split.',
    ],
    action: 'Get 30 g of protein into one meal today.',
    source: { label: 'Schoenfeld and Aragon 2018', url: 'https://pubmed.ncbi.nlm.nih.gov/29497353/' },
    // The 20 to 40 g per dose figure is the ISSN stand's, not Schoenfeld and Aragon's.
    extraSource: ISSN_PROTEIN,
  },
  {
    id: 'no-cook-protein',
    title: 'Protein with no cooking',
    cards: [
      'Dietitians asked for no-cook protein keep naming the same short list: tinned fish, Greek yogurt, rotisserie chicken, edamame, milk, nuts and seeds.',
      'None of them needs a pan. Most need a fork.',
      'Keep a few of them at home and a protein meal is a minute away. Search any of them in FreeBulk to see what a serving gives you.',
    ],
    action: 'Pick two foods from the list and keep them at home this week.',
    source: {
      label: 'NBC / TODAY: dietitians on no-cook proteins',
      url: 'https://www.nbcnewyork.com/news/health/dietitians-share-12-healthy-no-cook-proteins-hot-days/6521720/',
    },
  },
  {
    id: 'logging-enough',
    title: 'How much logging is enough',
    cards: [
      'In two six-month trials, logging at least two meals or snacks a day was the best marker of sticking with it and of weight loss.',
      'Another study counted a week as consistent at three logged days. More consistent weeks went with better results.',
      'These were weight-loss studies in general adults, and they show a link, not a cause. The practical reading: most days, a couple of entries.',
    ],
    action: 'Log two things you eat today. That is a full day by the study’s definition.',
    source: { label: 'Turner-McGrievy et al. 2019', url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC6856872' },
  },
  {
    id: 'no-streak',
    title: 'Why there is no streak to lose',
    cards: [
      'Seven studies in the Journal of Consumer Research found that once a streak breaks, people engage less afterwards, even when the break was not their fault.',
      'So FreeBulk does not keep a counter that falls to zero. It shows how many of the last 7 days you logged, and your total active days. A day off never lowers that total.',
      'Any log counts as showing up: a meal, a weigh-in, a glass of water. Hitting a calorie number is never part of it.',
    ],
    action: 'Log one thing today. That is the whole requirement.',
    source: {
      label: 'Silverman and Barasch 2023, Journal of Consumer Research',
      url: 'https://udspace.udel.edu/items/42ce576b-8e1f-429a-8541-e29e48dbcfbb/full',
    },
  },
  {
    id: 'reading-the-range',
    title: 'How to read the range',
    cards: [
      'A photo estimate in FreeBulk shows a range, not just one number. The middle is the best guess. The range is how far off it could be.',
      'Most of the error is portion size. The food is usually identified correctly; how much of it is on the plate is the hard part.',
      'In an NIH kitchen test of 102 weighed meals, presented as a conference abstract in 2026, photo trackers read about a third low on average, mostly by missing fat.',
      'FreeBulk was not part of that test. With oil, butter or sauce, check the amount before you log.',
    ],
    action: 'On your next scan, check the amount of any oil, butter or sauce before you log it.',
    source: { label: 'ScienceDaily report on the NIH / NIDDK test, 2026', url: 'https://sciencedaily.com/releases/2026/07/260726015237.htm' },
  },
  {
    id: 'surplus-size',
    title: 'How big a surplus',
    cards: [
      'A lean bulk needs only about 10 to 20 percent more calories than maintenance.',
      'The more advanced you are, the smaller the surplus should be, because muscle comes more slowly.',
      'The same review advises being more conservative still if fat gain becomes substantial.',
    ],
    action: 'Look at your calorie target on Home. Reaching it is the goal, not beating it.',
    source: IRAKI,
  },
  {
    id: 'rate-of-gain',
    title: 'How fast to gain',
    cards: [
      'A common guide for a lean bulk is to gain about 0.25 to 0.5 percent of your body weight per week.',
      'For an 80 kg lifter that works out to roughly 0.2 to 0.4 kg a week.',
      // INFERENCE: the note reasons this from the review's surplus advice; it is not a stated finding.
      'Faster gain tends to add more fat. Slower is fine while your lifts keep going up.',
      'Your weekly review reads your weight trend against a range like this one.',
    ],
    action: 'Weigh in today so your trend has a fresh point.',
    source: { label: 'Iraki et al. 2019, off-season nutrition review (full text)', url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC6680710' },
  },
  {
    id: 'weekly-averages',
    title: 'Why the week matters more than the day',
    cards: [
      'Scale weight jumps around from day to day for reasons that are not fat or muscle. One reading says very little.',
      'FreeBulk smooths your weigh-ins into a trend line, a moving average that filters the noise.',
      'The same goes for food. One high or low day barely moves a weekly average, and the weekly average is a steadier way to read how you are eating.',
    ],
    action: 'Open your weekly review and read the averages, not single days.',
    source: MACROFACTOR,
  },
  {
    id: 'adaptive-targets',
    title: 'How your target adapts',
    cards: [
      'If adaptive targets are on, FreeBulk estimates how much you burn from two things you log: what you eat and your weight trend.',
      'It keeps your plan the same. A gain plan stays a gain plan; only the estimate of what you burn is updated.',
      'Your target changes at most once a week, and only when the difference is at least 75 kcal. Small wobbles are ignored.',
      'Changing your calorie target by hand turns adapting off, so a calorie number you chose is never overwritten.',
    ],
    action: 'Log your weight twice this week. The estimate needs both food and weight.',
    source: MACROFACTOR,
  },
  {
    id: 'creatine',
    title: 'Creatine, the short version',
    cards: [
      'Creatine monohydrate is the most studied form, and the ISSN position stand reports it as safe and well tolerated in healthy adults, in studies running up to 5 years.',
      'You can skip the loading phase. About 3 g a day fills your muscles in roughly four weeks.',
      'The stand describes a steady daily dose. It is a habit more than a plan.',
    ],
    action: 'If you take creatine, turn on the creatine habit and tick it today.',
    // House safety advice: the research note did not check these groups.
    note: 'If you have a kidney condition, are under 18 or pregnant, ask a doctor first.',
    source: { label: 'ISSN position stand on creatine, 2017', url: 'https://pubmed.ncbi.nlm.nih.gov/28615996/' },
  },
  {
    id: 'eating-out',
    title: 'Eating out',
    cards: [
      'Dietitian roundups of fast-food orders keep landing on the same pattern for protein: grilled chicken in a sandwich or a bowl, or a double-patty burger.',
      'The same roundups point out that fast food runs high in sodium, fat and calories. That is worth knowing, and it is not a reason to skip logging it.',
      'A restaurant meal is harder to estimate than a packaged one, so expect a wider range. A rough entry still beats a blank day.',
    ],
    action: 'Next time you eat out, take the photo before the first bite.',
    source: { label: 'Eat This, Not That: dietitian fast-food roundup', url: 'https://www.eatthis.com/high-protein-fast-food' },
  },
  {
    id: 'no-window',
    title: 'The 30-minute window',
    cards: [
      'There is no 30-minute window to panic about after training.',
      'Training keeps muscle responsive to protein for at least 24 hours, so when you eat it is mostly a matter of what suits you.',
      'The daily total comes first. Timing is a tie-breaker.',
    ],
    action: 'Eat your post-workout meal when it suits you, and log it.',
    source: ISSN_PROTEIN,
  },
  {
    id: 'no-meal-cap',
    title: 'There is no 25 g ceiling',
    cards: [
      'You may have heard the body cannot use more than 20 to 25 g of protein in one meal.',
      'The research does not support a hard cap. Above that amount more is burned for energy, but some of the extra still goes to building tissue.',
      'So four meals is convenient, not mandatory. Fewer, larger protein meals still count.',
    ],
    action: 'If you only have time for two meals today, make both protein-heavy.',
    source: { label: 'Schoenfeld and Aragon 2018 (full text)', url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC5828430' },
  },
  {
    id: 'before-bed',
    title: 'Short on protein at night',
    cards: [
      'If the day ends and you are still short, 30 to 40 g of slow protein such as casein before sleep raises overnight muscle building.',
      'That finding is short-term: it measured muscle building overnight, not muscle gained over months.',
      'So treat it as optional. It helps mainly by adding to the daily total.',
    ],
    action: 'If you are short tonight, add one protein serving before bed and log it.',
    source: ISSN_PROTEIN,
  },
  {
    id: 'lifting-does-the-work',
    title: 'Protein helps. Lifting does the work.',
    cards: [
      'Across 49 trials, protein supplements added about 0.3 kg of lean mass on top of what training built.',
      'That is real, and it is small. The training itself does most of the work.',
      'Trained lifters get more from extra protein than beginners do.',
    ],
    action: 'If you trained today, log the session along with your meals.',
    source: MORTON,
  },
  {
    id: 'often-beats-perfect',
    title: 'Often beats perfect',
    cards: [
      'In a 24-week weight-loss programme, people who logged more often lost more. That is a link, not a cause.',
      'The time logging took also fell as the weeks went on. It gets quicker with practice.',
      'A fast, rough entry today is worth more than a perfect one you never make.',
    ],
    action: 'Log your next meal in under ten seconds: one photo, no edits.',
    source: { label: 'Harvey et al. 2019, “Log often, lose more”', url: 'https://pubmed.ncbi.nlm.nih.gov/30801989/' },
  },
  {
    id: 'protein-on-a-cut',
    title: 'More protein on a cut',
    cards: [
      'When you eat below maintenance, protein does a second job: it helps you keep the muscle you have.',
      'Across research groups, the range used for lean, trained people in a deficit is 1.6 to 2.7 g per kg of body weight a day.',
      'That reaches higher than the range for gaining, so protein matters more on a cut, not less.',
    ],
    action: 'If you are cutting, reach your protein target before anything else today.',
    source: { label: 'Roberts et al. 2020, nutrition for physique athletes', url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC7052702' },
  },
  {
    id: 'cutting-rate',
    title: 'How fast to cut',
    cards: [
      'To keep muscle on a cut, a common guide is to lose about 0.5 to 1 percent of body weight per week.',
      'For an 80 kg lifter that works out to roughly 0.4 to 0.8 kg a week.',
      'Faster loss tends to cost muscle and training performance. The leaner you are, the more the slow end makes sense.',
    ],
    action: 'Check your weight trend in your weekly review against that range.',
    source: HELMS,
  },
  {
    // Safety: always open, and reachable from anywhere with /learn?lesson=under-fuelling.
    id: 'under-fuelling',
    alwaysOpen: true,
    title: 'Signs you are eating too little',
    cards: [
      'Sports medicine has a name for training on too little food for too long: relative energy deficiency in sport.',
      'Warning signs include a low sex drive, missed periods and repeated bone stress injuries.',
      'These are signs of under-fuelling, not of discipline. FreeBulk cannot diagnose them.',
    ],
    action: 'If any of these sound familiar, move your goal to maintain and talk to a clinician.',
    source: {
      label: 'BMJ Group on the 2023 IOC consensus statement',
      url: 'https://bmjgroup.com/prolonged-mismatch-between-calories-eaten-and-burned-may-be-putting-many-athletes-at-risk-of-reds/',
    },
  },
]

/** 'open' is readable now without being the next step on the path (see `Lesson.alwaysOpen`). */
export type LessonState = 'done' | 'next' | 'open' | 'locked'

export interface LessonPath {
  steps: Array<{ lesson: Lesson; state: LessonState }>
  /** The one obvious next step. Null when every lesson is done, or the next one opens on the next active day. */
  next: Lesson | null
  doneCount: number
}

/**
 * The path: lessons in order, one new lesson opening per active day, so there
 * is never more than one "next". Finished lessons stay readable.
 */
export function lessonPath(done: ReadonlySet<string>, activeDays: number, lessons: readonly Lesson[] = LESSONS): LessonPath {
  const open = Math.max(1, activeDays)
  const nextIndex = lessons.findIndex((l) => !done.has(l.id))
  const steps = lessons.map((lesson, i) => ({
    lesson,
    state: (done.has(lesson.id)
      ? 'done'
      : i === nextIndex && i < open
        ? 'next'
        : lesson.alwaysOpen
          ? 'open'
          : 'locked') as LessonState,
  }))
  return {
    steps,
    next: steps.find((s) => s.state === 'next')?.lesson ?? null,
    doneCount: lessons.filter((l) => done.has(l.id)).length,
  }
}

/** Reading time: about three cards a minute. */
export const lessonMinutes = (lesson: Lesson) => `${Math.max(1, Math.round(lesson.cards.length / 3))} min`

/** What a lesson card on Progress says, and whether it opens (a locked lesson does not). */
export function lessonCard({ lesson, state }: LessonPath['steps'][number]): { caption: string; label: string; opens: boolean } {
  if (state === 'locked') return { caption: 'Locked', label: `${lesson.title}. Locked. Unlocks as you keep logging.`, opens: false }
  const caption = state === 'done' ? 'Finished' : `${state === 'next' ? 'Up Next' : 'Open Any Time'} · ${lessonMinutes(lesson)}`
  return { caption, label: `${lesson.title}. ${caption}. Opens the lesson.`, opens: true }
}
