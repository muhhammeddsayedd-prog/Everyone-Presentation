// Node test runs import React components that `import './X.css'`. Next bundles
// those; plain Node cannot parse CSS. Under test, a stylesheet is an empty module.
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`
export async function load(url, context, next) {
  if (url.endsWith('.css')) return { format: 'module', source: 'export default {};', shortCircuit: true };
  return next(url, context);
}`));
