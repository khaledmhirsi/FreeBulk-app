import { Redirect } from 'expo-router'

/** Edit Targets lives in Profile > Plan and Targets now. Kept as a route so old links still land there. */
export default function EditGoals() {
  return <Redirect href={'/profile/plan' as never} />
}
