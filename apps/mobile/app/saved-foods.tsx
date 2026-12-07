import { Redirect } from 'expo-router'

/** Saved meals live in My Meals now; this route stays so old links and deep links still land there. */
export default function SavedFoods() {
  return <Redirect href="/fast-meals" />
}
