import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { latestRelease, repository, runSummary, workflowRuns } from './github.mjs';
import { runSmoke } from './smoke.mjs';

export async function collectProductionStatus(options = {}) {
  const release = latestRelease();
  const productionRuns = workflowRuns('production.yml');
  const expectedVersion = options.expectedVersion || release?.tag_name;
  const smoke = await runSmoke({ profile: 'production', expectedVersion, ...options });
  return { repository, release, productionRuns, smoke };
}

function main() {
  const release = latestRelease();
  const productionRuns = workflowRuns('production.yml');
  console.log(`Репозиторий: ${repository}`);
  console.log(`Последний релиз: ${release?.tag_name || 'не найден'}`);
  console.log(`Последний запуск продакшена: ${runSummary(productionRuns[0])}`);
  return runSmoke({ profile: 'production', expectedVersion: release?.tag_name });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`Ошибка production-status: ${error.message}`);
    process.exitCode = 1;
  });
}
