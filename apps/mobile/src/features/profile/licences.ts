import { BODY_ART_NOTICE, BODY_ART_SOURCE } from '../workouts/body-art'

export const LICENCES: ReadonlyArray<{
  name: string
  licence: string
  text: string
}> = [
  {
    name: `Body Art, ${BODY_ART_SOURCE}`,
    licence: 'MIT',
    text: BODY_ART_NOTICE,
  },
  {
    name: 'FreeBulk',
    licence: 'AGPL-3.0',
    text: 'FreeBulk is free software under the GNU Affero General Public License, version 3. The source code is linked under About.',
  },
]
