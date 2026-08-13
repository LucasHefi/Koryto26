import {
  exitCodeForReport,
  inspectAndroidRelease,
  repositoryRootFromScript,
} from '../src/index.ts'

async function main(): Promise<void> {
  const report = await inspectAndroidRelease(repositoryRootFromScript())
  console.log(JSON.stringify(report, null, 2))
  process.exitCode = exitCodeForReport(report)
}

await main()
