// Test helper: the same conversion as the site, on the npm copies of the data sources
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { convertCaniuse, type RawCaniuse } from './data/caniuse'
import type { CaniuseDb } from './data/types'
import { addWebFeatures, type RawWebFeatures } from './data/webfeatures'

const require = createRequire(import.meta.url)
const read = <T>(path: string): T => JSON.parse(readFileSync(require.resolve(path), 'utf8')) as T

export function testDb(withWebFeatures = true): CaniuseDb {
  const db = convertCaniuse(read<RawCaniuse>('caniuse-db/fulldata-json/data-2.0.json'))
  if (withWebFeatures) addWebFeatures(db, read<RawWebFeatures>('web-features/data.json'), {})
  return db
}
