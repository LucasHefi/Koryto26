import {
  loadResearchCatalog,
  type ResearchCatalog,
} from '../../../packages/historical-data/src/research-catalog.ts'

import manifestJson from '../../../docs/data/czech-politics/manifest.json?raw'
import sourcesJsonl from '../../../docs/data/czech-politics/sources.jsonl?raw'
import peopleJsonl from '../../../docs/data/czech-politics/people.jsonl?raw'
import rolesJsonl from '../../../docs/data/czech-politics/roles.jsonl?raw'
import governmentsJsonl from '../../../docs/data/czech-politics/governments.jsonl?raw'
import governmentProgramsJsonl from '../../../docs/data/czech-politics/government-programs.jsonl?raw'
import electionsJsonl from '../../../docs/data/czech-politics/elections.jsonl?raw'
import electionResultsJsonl from '../../../docs/data/czech-politics/election-results.jsonl?raw'
import partiesJsonl from '../../../docs/data/czech-politics/parties.jsonl?raw'
import partyLeadershipJsonl from '../../../docs/data/czech-politics/party-leadership.jsonl?raw'
import partyProgramsJsonl from '../../../docs/data/czech-politics/party-programs.jsonl?raw'
import positionsJsonl from '../../../docs/data/czech-politics/positions.jsonl?raw'
import businessInterestsJsonl from '../../../docs/data/czech-politics/business-interests.jsonl?raw'
import publicEventsJsonl from '../../../docs/data/czech-politics/public-events.jsonl?raw'

/**
 * The bundled research registry. Vite embeds the reviewed JSONL files at
 * build time, so the browser never performs live scraping or silently falls
 * back to a hand-written subset of the research data.
 */
export const HISTORICAL_RESEARCH_CATALOG: ResearchCatalog = loadResearchCatalog({
  manifestJson,
  sourcesJsonl,
  peopleJsonl,
  rolesJsonl,
  governmentsJsonl,
  governmentProgramsJsonl,
  electionsJsonl,
  electionResultsJsonl,
  partiesJsonl,
  partyLeadershipJsonl,
  partyProgramsJsonl,
  positionsJsonl,
  businessInterestsJsonl,
  publicEventsJsonl,
})

export function recordsForSubject(catalog: ResearchCatalog, subjectId: string): readonly string[] {
  const records = [
    ...catalog.roles,
    ...catalog.governmentPrograms,
    ...catalog.positions,
    ...catalog.businessInterests,
  ]
  return records
    .filter((record) => record.subjectId === subjectId || record.personId === subjectId || record.partyId === subjectId || record.governmentId === subjectId)
    .map((record) => record.id)
}
