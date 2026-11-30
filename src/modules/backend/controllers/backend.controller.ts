import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { ErrorCode } from '../../../common/constants/error-codes.constants';
import { ApiDomainErrors } from '../../../common/decorators/api-domain-errors.decorator';
import { BackendSessionDto } from '../dtos/backend-session.dto';
import { BackendStatusDto } from '../dtos/backend-status.dto';
import { BackendConnectionService } from '../services/backend-connection.service';

@ApiTags('backend')
@Controller('backend')
export class BackendController {
  constructor(private readonly connection: BackendConnectionService) {}

  @Get('status')
  status(): BackendStatusDto {
    return this.connection.status();
  }

  @Put('session')
  @ApiDomainErrors(ErrorCode.BACKEND_SESSION_REJECTED, ErrorCode.BACKEND_LOGIN_FAILED)
  putSession(@Body() body: BackendSessionDto): Promise<BackendStatusDto> {
    return this.connection.putSession(body);
  }

  @Delete('session')
  deleteSession(): Promise<BackendStatusDto> {
    return this.connection.deleteSession();
  }

  @Post('sync')
  @HttpCode(HttpStatus.OK)
  @ApiDomainErrors(ErrorCode.BACKEND_NOT_CONNECTED)
  sync(): Promise<BackendStatusDto> {
    return this.connection.syncNow();
  }
}
