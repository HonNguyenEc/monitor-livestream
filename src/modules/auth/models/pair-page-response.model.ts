import { HttpStatus } from '@nestjs/common';

export interface PairPageResponse {
  status: HttpStatus;
  headers: Record<string, string>;
  body: string;
}
