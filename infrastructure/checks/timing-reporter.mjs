import { relative } from 'node:path';

export default class TimingReporter {
  times = {};
  onTestEnd(test, result) {
    if (result.status !== 'passed' || test.parent.project().name !== 'scenarios') return;
    const file = relative('e2e', test.location.file).replaceAll('\\', '/');
    this.times[file] = (this.times[file] ?? 0) + result.duration;
  }
  onEnd() {
    console.log('E2E_TIMES=' + JSON.stringify(this.times));
  }
}
