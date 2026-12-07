import { Form, FormSection, FormValue } from '../../../src/ui/Form'
import { LICENCES } from '../../../src/features/profile/licences'

/** Licences: the notice each piece of vendored work asks us to keep. */
export default function Licences() {
  return (
    <Form>
      {LICENCES.map((l) => (
        <FormSection key={l.name} title={l.name} footer={l.text}>
          <FormValue label="License" value={l.licence} />
        </FormSection>
      ))}
    </Form>
  )
}
