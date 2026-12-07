import { useEffect, useState } from 'react'
import { FLAT_FLOOR_KCAL, MACRO_RULES } from '@nutai/goals'
import { onLogChanged } from '../../../src/data/events'
import { currentGoal, type CurrentGoal } from '../../../src/data/repo'
import { Form, FormNote, FormRow, FormSection, FormValue } from '../../../src/ui/Form'

/** How the Numbers Work: your own figures, then what each kind of number means. */
export default function HowTheNumbersWork() {
  const [goal, setGoal] = useState<CurrentGoal | null>(null)

  useEffect(() => {
    let alive = true
    const load = () => void currentGoal().then((g) => alive && setGoal(g))
    load()
    // A weigh-in or the weekly adapt can move these while the page is open.
    const off = onLogChanged(load)
    return () => {
      alive = false
      off()
    }
  }, [])

  return (
    <Form>
      {goal ? (
        <FormSection title="Yours">
          <FormValue label="Energy at Rest (BMR)" value={`${Math.round(goal.bmr).toLocaleString()} kcal`} />
          <FormValue label="Daily Burn Estimate" value={`${Math.round(goal.tdee).toLocaleString()} kcal`} />
          <FormValue label="Your Target" value={`${Math.round(goal.targetKcal).toLocaleString()} kcal`} strong />
          {goal.floorApplied ? (
            <FormNote tone="uncertain">
              {`Raised to FreeBulk's minimum. Your inputs alone gave ${Math.round(goal.targetRawKcal).toLocaleString()} kcal.`}
            </FormNote>
          ) : null}
        </FormSection>
      ) : null}

      <FormSection title="What They Mean" footer="All of them are estimates from population equations, not measurements of you.">
        <FormRow
          label="Protein Target"
          subtitle={`Grams per kilogram of your body weight: ${MACRO_RULES.gain.proteinPerKg} to build muscle, ${MACRO_RULES.maintain.proteinPerKg} to maintain, ${MACRO_RULES.lose.proteinPerKg} when losing fat.`}
          chevron={false}
        />
        <FormRow
          label="Calorie Target"
          subtitle="The energy your body uses at rest (the Mifflin-St Jeor equation), scaled for how often you train, then raised or lowered for your goal."
          chevron={false}
        />
        <FormRow
          label="The Floor"
          subtitle={`FreeBulk never sets calories under 1.2 times your resting energy use, or under ${FLAT_FLOOR_KCAL.male.toLocaleString()} kcal for men, ${FLAT_FLOOR_KCAL.female.toLocaleString()} otherwise.`}
          chevron={false}
        />
        <FormRow label="Photo Scans" subtitle="Always an estimate with a range. Portion size is the largest source of error." chevron={false} />
      </FormSection>
    </Form>
  )
}
