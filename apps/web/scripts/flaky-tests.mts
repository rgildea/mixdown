// The tests that failed and then passed on their retry, from Playwright's JSON results (#1004).

/** The parts of Playwright's JSON report this reads. */
export type Suite = {
  title: string;
  file: string;
  specs: { title: string; tests: { projectName: string; status: string }[] }[];
  suites?: Suite[];
};

/** "[project] file: title" of each flaky test. A `describe`'s title goes before the test's. */
export function flakyTests(report: { suites: Suite[] }): string[] {
  const inSuite = (suite: Suite, titles: string[]): string[] => [
    ...suite.specs.flatMap((spec) =>
      spec.tests
        .filter((t) => t.status === "flaky")
        .map((t) => `[${t.projectName}] ${suite.file}: ${[...titles, spec.title].join(" › ")}`),
    ),
    ...(suite.suites ?? []).flatMap((s) => inSuite(s, [...titles, s.title])),
  ];
  // The outermost suites are the files.
  return report.suites.flatMap((file) => inSuite(file, []));
}
