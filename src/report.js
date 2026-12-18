// The text of a report: one line per finding, failures first.

/**
 * @param {string} what the check, e.g. "expectLayout"
 * @param {{ status: 'fail' | 'inconclusive', message: string }[]} findings
 * @param {string} scope what was checked, e.g. '8 elements of "Login / Desktop"'
 */
export function formatReport(what, findings, scope) {
  const failed = findings.filter((f) => f.status === 'fail');
  const inconclusive = findings.filter((f) => f.status === 'inconclusive');
  const head = `${what}: ${failed.length} failed, ${inconclusive.length} inconclusive, in ${scope}`;
  const lines = [
    ...failed.map((f) => `  FAIL          ${f.message}`),
    ...inconclusive.map((f) => `  INCONCLUSIVE  ${f.message}`),
  ];
  return [head, ...lines].join('\n');
}
