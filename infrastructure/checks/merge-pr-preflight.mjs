export const releaseBranch = 'release-please--branches--main';

function pause() {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10_000);
}

export function releasePreflight(repo, pr, gh, wait = pause) {
  const api = (path, ...args) =>
    JSON.parse(gh('api', '--hostname', 'github.com', `repos/${repo}/${path}`, ...args));
  const main = pr.base.sha;
  function verifyMain() {
    if (!/^[a-f0-9]{40}$/.test(main ?? '') || api('git/ref/heads/main').object?.sha !== main)
      throw new Error('Изменился main. Дождитесь обновления релизного PR и повторите merge-pr.');
  }
  verifyMain();
  const comparison = api(`compare/${main}...${pr.head.sha}`);
  if (comparison.status !== 'ahead' || comparison.merge_base_commit?.sha !== main)
    throw new Error('Релизный PR отстаёт от main. Дождитесь обновления Release Please.');
  // Compare возвращает не более 300 файлов. Неполный список не подтверждает совпадение.
  const files = comparison.files;
  const production = /^infrastructure\/production(?:\/|$)|^\.github\/workflows\/production\.yml$/;
  if (
    !Array.isArray(files) ||
    !files.length ||
    files.length >= 300 ||
    files.some(
      ({ filename, previous_filename }) =>
        !filename || production.test(filename) || production.test(previous_filename),
    )
  )
    throw new Error(
      'Не подтверждено совпадение комплекта production и workflow с main. Внесите изменения отдельным PR и синхронизируйте комплект по docs/production.md.',
    );

  const { workflow_run_id: id } = api(
    'actions/workflows/production.yml/dispatches',
    '-H',
    'X-GitHub-Api-Version: 2026-03-10',
    '-f',
    'ref=main',
    '-f',
    'inputs[tag]=preflight',
  );
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error('GitHub не вернул ID запуска preflight.');
  console.log(`Preflight main ${main}: https://github.com/${repo}/actions/runs/${id}`);
  const path = `actions/runs/${id}`;
  const deadline = Date.now() + 35 * 60_000;
  while (Date.now() < deadline) {
    const run = api(path);
    if (
      run.id !== id ||
      run.path !== '.github/workflows/production.yml' ||
      run.event !== 'workflow_dispatch' ||
      run.head_branch !== 'main' ||
      run.head_sha !== main ||
      run.run_attempt !== 1
    )
      throw new Error(`Запуск preflight ${id} не соответствует проверяемому main ${main}.`);
    if (run.status === 'completed') {
      if (
        run.conclusion === 'success' &&
        api(`${path}/attempts/1/jobs`).jobs.some((job) => job.name === 'deploy' && job.conclusion === 'success')
      )
        return verifyMain;
      throw new Error(
        `Preflight ${id} не пройден. Проверьте журнал Actions. При расхождении синхронизируйте комплект из ${main} по docs/production.md (Синхронизация конфигурации) и повторите merge-pr.`,
      );
    }
    wait();
  }
  throw new Error(`Истекло время ожидания preflight ${id}. Проверьте журнал Actions.`);
}
