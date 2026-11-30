import { delimiter, join } from 'node:path';

import { isFile } from '../fs/is-file';
import { ExternalTool, toolFileName } from './external-tool';

const SURROUNDING_QUOTES = /^"|"$/g;

/** The tool in the first of `toolFolders` that has it, else on PATH; null when none has it. */
export async function findTool(
  tool: ExternalTool,
  toolFolders: readonly string[],
  pathEnv: string = process.env.PATH ?? '',
): Promise<string | null> {
  const file = toolFileName(tool);
  const folders = [...toolFolders, ...pathEnv.split(delimiter)];
  for (const folder of folders) {
    const clean = folder.replace(SURROUNDING_QUOTES, '');
    if (clean === '') continue;
    const candidate = join(clean, file);
    if (await isFile(candidate)) return candidate;
  }
  return null;
}
