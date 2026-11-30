import { Body, Controller, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { SELLER_ACCOUNT_ROUTE, SHOPEE_ROUTE } from '../../../common/constants/app.constants';
import { ErrorCode } from '../../../common/constants/error-codes.constants';
import { ApiDomainErrors } from '../../../common/decorators/api-domain-errors.decorator';
import { SellerAccountRequestDto } from '../dtos/seller-account-request.dto';
import { SellerAccountDto } from '../dtos/seller-account.dto';
import { SellerAccountService } from '../services/seller-account.service';

@ApiTags('shopee')
@Controller(SHOPEE_ROUTE)
export class SellerAccountController {
  constructor(private readonly sellerAccounts: SellerAccountService) {}

  @Post(SELLER_ACCOUNT_ROUTE)
  @ApiDomainErrors(ErrorCode.SELLER_CENTER_UNAVAILABLE, ErrorCode.COOKIES_FILE_UNREADABLE)
  register(@Body() body: SellerAccountRequestDto): Promise<SellerAccountDto> {
    return this.sellerAccounts.register(body.cookie);
  }
}
