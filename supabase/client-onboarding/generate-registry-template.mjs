import { readFileSync, writeFileSync } from 'node:fs';
import { generateNew, checksums } from './generate-install.mjs';
const id = 'hollobiz_onboarding_template';
const destination = new URL('../../app/_lib/client-install-template.ts', import.meta.url);
const generated = '// Generated from the committed SQL generator. Do not edit manually.\nimport "server-only";\nexport const INSTALL_TEMPLATE_ID = '+JSON.stringify(id)+';\nexport const INSTALL_CHECKSUMS = '+JSON.stringify(checksums)+' as const;\nexport const INSTALL_TEMPLATE = '+JSON.stringify(generateNew(id))+';\n';
if (process.argv[2] === '--check') {
  if (readFileSync(destination,'utf8') !== generated) throw Error('Registry SQL template is out of date');
  console.log('PASS: registry SQL template matches canonical generator');
} else if (process.argv.length === 2) {
  writeFileSync(destination, generated);
} else throw Error('Usage: generate-registry-template.mjs [--check]');
