export { MpvPlayer } from './models/mpv-player.model';
export { PlayersModule } from './players.module';
export { MpvIpcClient, mpvPipePath, newLaunchId } from './services/mpv-ipc-client';
export { MPV_IPC_CLIENT_FACTORY, MpvIpcClientFactory } from './services/mpv-ipc-client.factory';
export { MpvPlayerProvider } from './services/mpv-player.provider';
export { mpvLaunchArgs } from './utils/mpv-launch-args';
export { isMpvExe } from './utils/player-paths';
