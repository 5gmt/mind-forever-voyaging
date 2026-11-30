import { appendFileSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";

export function completeReport(report) {
  const ids = report?.expected?.map(t => t.id) ?? [];
  const results = report?.results ?? [];
  return report?.status === "passed" && ids.length > 0 && new Set(ids).size === ids.length &&
    results.length === ids.length && new Set(results.map(t => t.id)).size === ids.length &&
    results.every(t => ids.includes(t.id) && t.status === "passed" && t.retry === 0) &&
    Array.isArray(report.errors) && report.errors.length === 0;
}

// Incremental metadata survives a timeout after onBegin/onTestEnd. Attachments stay on disk.
export default class EvidenceReporter {
  constructor() {
    this.file = resolve(process.env.CI_TEST_REPORT ?? "test-results/ci-test-report.json");
    this.report = { expected: [], results: [], errors: [], status: "interrupted" };
  }
  save() {
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileSync(`${this.file}.tmp`, JSON.stringify(this.report, null, 2) + "\n");
    renameSync(`${this.file}.tmp`, this.file);
  }
  onBegin(config, suite) {
    this.report.expected = suite.allTests().map(t => ({
      id: t.id, title: t.titlePath().slice(1).join(" > "),
      file: relative(config.rootDir, t.location.file), project: t.parent.project()?.name,
    }));
    this.save();
  }
  onTestEnd(test, result) {
    this.report.results.push({
      id: test.id, status: result.status, retry: result.retry, durationMs: result.duration, timeoutMs: test.timeout,
      errors: result.errors.map(e => (e.stack ?? e.message ?? String(e)).slice(0, 16000)),
      attachments: result.attachments.filter(a => a.path).map(a => ({
        name: a.name, path: relative(dirname(this.file), a.path).split("\\").join("/"),
        contentType: a.contentType,
      })),
    });
    this.save();
  }
  onError(error) {
    this.report.errors.push((error.stack ?? error.message ?? String(error)).slice(0, 16000));
    this.save();
  }
  onEnd(result) {
    this.report.status = result.status;
    this.report.durationMs = result.duration;
    this.save();
    if (process.env.GITHUB_STEP_SUMMARY) {
      const lines = ["### Browser case durations", "",
        "Elapsed time includes teardown. Usage >=90% is advisory; limits and acceptance rules are unchanged.", "",
        "| Test | Status | Seconds | Limit seconds | Usage |", "| --- | --- | ---: | ---: | --- |"];
      for (const test of this.report.expected) {
        const result = this.report.results.find(r => r.id === test.id);
        const limit = result?.timeoutMs;
        const usage = limit > 0 ? result.durationMs / limit * 100 : null;
        lines.push(`| ${test.title.replaceAll("|", "\\|")} | ${result?.status ?? "missing"} | ${result ? (result.durationMs / 1000).toFixed(1) : "—"} | ${limit > 0 ? (limit / 1000).toFixed(1) : "—"} | ${usage === null ? "—" : `${usage.toFixed(1)}%${usage >= 90 ? " NEAR LIMIT" : ""}`} |`);
      }
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join("\n") + "\n");
    }
    // No skip, retry, xfail or partial enumeration may masquerade as Full acceptance.
    if (!completeReport(this.report)) return { status: "failed" };
  }
}
