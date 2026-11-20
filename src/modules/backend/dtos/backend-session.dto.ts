import { IsNotEmpty, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

import {
  SESSION_HINT_MAX_LENGTH,
  SESSION_TOKEN_MAX_LENGTH,
  SESSION_TOKEN_PATTERN,
} from '../constants/backend.constants';

/** The livestream-backend token pair of the account logged in to livestream-admin, without the `Bearer ` prefix. */
export class BackendSessionDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(SESSION_TOKEN_MAX_LENGTH)
  @Matches(SESSION_TOKEN_PATTERN)
  access_token: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(SESSION_TOKEN_MAX_LENGTH)
  @Matches(SESSION_TOKEN_PATTERN)
  refresh_token: string;

  /** Display hint only: livestream-backend has no endpoint that returns the email. */
  @IsOptional()
  @IsString()
  @MaxLength(SESSION_HINT_MAX_LENGTH)
  email?: string;

  @IsOptional()
  @IsString()
  @MaxLength(SESSION_HINT_MAX_LENGTH)
  name?: string;
}
