import { router } from 'expo-router'
import { useTheme } from '../../../src/theme/ThemeProvider'
import { Form, FormRow, FormSection } from '../../../src/ui/Form'

/** Help and Privacy: how the numbers work, accuracy, support, privacy and About. */
export default function Help() {
  const theme = useTheme()
  return (
    <Form>
      <FormSection footer="FreeBulk's estimates are AI-generated approximations and may not be accurate. It is not a medical device and does not diagnose, treat, cure or prevent any condition. Consult a registered dietitian or healthcare provider before making medical decisions.">
        <FormRow
          label="How the Numbers Work"
          icon="info"
          iconColor={theme.neutral}
          onPress={() => router.push('/profile/numbers' as never)}
        />
        <FormRow label="How Accurate Is This?" icon="gauge" iconColor={theme.uncertain} onPress={() => router.push('/accuracy')} />
        <FormRow label="Support" icon="heart" iconColor={theme.neutral} onPress={() => router.push('/support')} />
        <FormRow label="Privacy" icon="lock" iconColor={theme.neutral} onPress={() => router.push('/privacy')} />
        <FormRow label="About" icon="help" iconColor={theme.neutral} onPress={() => router.push('/profile/about' as never)} />
      </FormSection>
    </Form>
  )
}
