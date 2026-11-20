export class BackendStatusDto {
  connected: boolean;
  /** Scheme and masked host of livestream-backend, e.g. `https://aut•••.example.vn`. */
  backend: string;
  /** Masked email hint of the session push, e.g. `ad•••@example.com`; empty while disconnected or when none was sent. */
  email: string;
  name: string;
  role: string;
  synced_at: string | null;
  error: string | null;
  brands: number;
  schedules: number;
  api_calls_5m: number;
}
