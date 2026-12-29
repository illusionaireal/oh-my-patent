/** Check extracted inventories, including files explicitly selected by npm. */
export function assertReleaseFiles(names) {
  for (const name of names) {
    const segments = name.replaceAll('\\', '/').split('/');
    if (segments.some(segment => /^(?:__tests__|__fixtures__|tests?|fixtures?|evals?|benchmarks?|debug|coverage|\.audit-reports)(?:[._-]|$)/i.test(segment))
      || /\.(?:test|spec|bench|debug)\.[cm]?[jt]sx?(?:\.map)?$/i.test(name)) {
      throw new Error('Development-only release entry: ' + name);
    }
  }
}
