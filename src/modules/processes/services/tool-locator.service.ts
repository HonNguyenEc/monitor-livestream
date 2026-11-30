import { dirname, join } from 'node:path';
import { isSea } from 'node:sea';
import { Inject, Injectable } from '@nestjs/common';

import { ExternalTool } from '../../../common/process/external-tool';
import { findTool } from '../../../common/process/find-tool';
import { TOOLS_FOLDER } from '../../../common/process/process.constants';
import { DATA_DIR } from '../../../config/data-dir.module';

/**
 * Where yt-dlp and FFmpeg are: the data folder's tools directory, then (installed copy) the tools
 * the installer put beside the executable, then PATH. The data folder wins so an operator can drop in
 * a newer build. Looked up on every use, so a tool installed while the service runs is found.
 */
@Injectable()
export class ToolLocator {
  constructor(@Inject(DATA_DIR) private readonly dataDir: string) {}

  find(tool: ExternalTool): Promise<string | null> {
    const folders = [join(this.dataDir, TOOLS_FOLDER)];
    if (isSea()) folders.push(join(dirname(process.execPath), TOOLS_FOLDER));
    return findTool(tool, folders);
  }
}
