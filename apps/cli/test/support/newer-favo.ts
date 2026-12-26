import { writeFileSync } from 'node:fs';

const args = process.argv.slice(2);

if (args.includes('--version')) console.log('99.0.0');
else writeFileSync(`${process.env.FAVO_HOME}/restarted`, JSON.stringify(args));
