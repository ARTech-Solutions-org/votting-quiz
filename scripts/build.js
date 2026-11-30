import { cp, mkdir } from 'node:fs/promises';
import { designFiles } from '../assets.js';

await cp('public', 'dist', { recursive: true });
for (const section of ['CLE', 'SLE']) {
  const directory = 'dist/design/' + section;
  await mkdir(directory, { recursive: true });
  for (const [name, source] of designFiles) {
    await cp('design (1)/' + section + '/' + source, directory + '/' + name + '.png');
  }
}
