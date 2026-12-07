import { router } from 'expo-router'
import { Linking } from 'react-native'
import { useTheme } from '../../../src/theme/ThemeProvider'
import { Form, FormRow, FormSection, FormValue } from '../../../src/ui/Form'

// AGPL-3.0 §13: users can get the source of the version they run. The public repo the README clones.
const SOURCE_URL = 'https://github.com/khaledmhirsi/FreeBulk-app'

/** About: the licence, the source and the data credit. Later rows (Licences) append to this one section. */
export default function About() {
  const theme = useTheme()
  return (
    <Form>
      <FormSection title="About">
        <FormValue label="License" value="AGPL-3.0" />
        <FormRow
          label="Source Code"
          icon="link"
          iconColor={theme.neutral}
          accessibilityHint="Opens in your browser"
          onPress={() => void Linking.openURL(SOURCE_URL)}
        />
        <FormValue label="Nutrition Data" value="USDA, CC0" />
        <FormRow label="Licences" icon="receipt" iconColor={theme.neutral} onPress={() => router.push('/profile/licences' as never)} />
      </FormSection>
    </Form>
  )
}
