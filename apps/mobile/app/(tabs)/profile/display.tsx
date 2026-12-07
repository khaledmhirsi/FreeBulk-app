import { emitLogChanged } from '../../../src/data/events'
import { setCreatineTracking, useGame } from '../../../src/features/game'
import { usePreferences } from '../../../src/hooks/usePreferences'
import { useTheme } from '../../../src/theme/ThemeProvider'
import { Form, FormPicker, FormSection, FormToggle } from '../../../src/ui/Form'

const EMPHASIS: ReadonlyArray<{ value: 'protein' | 'calories'; label: string }> = [
  { value: 'protein', label: 'Protein' },
  { value: 'calories', label: 'Calories' },
]

/** Display: what the app shows you. Every switch saves at once and never changes a number. */
export default function DisplaySettings() {
  const theme = useTheme()
  const { prefs, set } = usePreferences()
  const game = useGame()

  return (
    <Form>
        {prefs ? (
          <>
            <FormSection>
              <FormPicker
                label="Units"
                options={[
                  { value: 'metric', label: 'Metric (kg)' },
                  { value: 'imperial', label: 'Imperial (lb)' },
                ]}
                value={prefs.units}
                onChange={(v) => void set('units', v)}
              />
            </FormSection>

            <FormSection title="Home">
              <FormPicker
                label="Main Number on Home"
                options={EMPHASIS}
                // Summary leads with protein for every value except calories (src/features/home/hero-core.ts).
                value={prefs.todayEmphasis === 'calories' ? 'calories' : 'protein'}
                onChange={(v) => void set('todayEmphasis', v)}
              />
              <FormToggle
                label="Show Streak Days"
                subtitle="Days in a row with something logged"
                value={prefs.streakEnabled}
                onValueChange={(v) => void set('streakEnabled', v)}
              />
            </FormSection>

            <FormSection title="Food" footer="These change what you see, never your numbers.">
              <FormToggle
                label="Show Meal Score"
                subtitle="Last on the Food tab"
                value={prefs.healthScoreVisible}
                onValueChange={(v) => void set('healthScoreVisible', v)}
              />
              <FormToggle
                label="Pin My Meals"
                subtitle="Saved meals come first in Eat Again on the Food tab"
                value={prefs.savedMealsPinned}
                onValueChange={(v) => void set('savedMealsPinned', v)}
              />
              {game ? (
                <FormToggle
                  label="Track Creatine"
                  subtitle="A daily tick at the top of Food"
                  icon="bolt"
                  iconColor={theme.indigo}
                  value={game.creatineTracking}
                  // The game cards hear the lane's own signal; this one reaches every other open surface.
                  onValueChange={(v) => void setCreatineTracking(v).then(() => emitLogChanged('preference'))}
                />
              ) : null}
            </FormSection>
          </>
        ) : null}
    </Form>
  )
}
